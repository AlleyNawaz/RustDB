// RustDB.app launcher.
//
// A small AppKit window that supervises the bundled `rustdb-server` helper and
// opens the local Studio (the existing web workbench) in the default browser.
//
// Design rules:
// - Every resource is located through Bundle APIs, never the working directory.
// - The app bundle (and a mounted DMG) is treated as read-only.
// - Data lives in ~/Library/Application Support/RustDB, logs in ~/Library/Logs/RustDB.
// - The launcher only ever signals the child process it started itself (or a
//   recorded orphan whose executable path matches the recorded helper path).
// - No login items, daemons, telemetry, auto-update, or privileged helpers.

import AppKit
import Darwin

// MARK: - Paths

struct StudioPaths {
    let serverURL: URL
    let cliURL: URL
    let webDirURL: URL
    let dataDirURL: URL
    let logDirURL: URL

    var studioDBURL: URL { dataDirURL.appendingPathComponent("studio.rdb") }
    var sampleDBURL: URL { dataDirURL.appendingPathComponent("sample-university.rdb") }
    var pidRecordURL: URL { dataDirURL.appendingPathComponent("launcher-server.json") }
    var launcherLogURL: URL { logDirURL.appendingPathComponent("launcher.log") }
    var serverLogURL: URL { logDirURL.appendingPathComponent("server.log") }

    static func resolve() throws -> StudioPaths {
        let bundle = Bundle.main
        // Helpers live in Contents/Helpers so they are signed as nested code
        // and are not mistaken for the main executable.
        let helpers = bundle.bundleURL
            .appendingPathComponent("Contents", isDirectory: true)
            .appendingPathComponent("Helpers", isDirectory: true)
        let server = helpers.appendingPathComponent("rustdb-server")
        let cli = helpers.appendingPathComponent("rustdb-cli")
        guard let resources = bundle.resourceURL else {
            throw LauncherError("The app bundle has no Resources directory.")
        }
        let web = resources.appendingPathComponent("web", isDirectory: true)

        let fm = FileManager.default
        for (url, what) in [(server, "rustdb-server helper"), (cli, "rustdb-cli helper")] {
            guard fm.isExecutableFile(atPath: url.path) else {
                throw LauncherError("The bundled \(what) is missing or not executable at \(url.path). Reinstall RustDB.")
            }
        }
        guard fm.fileExists(atPath: web.appendingPathComponent("index.html").path) else {
            throw LauncherError("The bundled Studio web assets are missing at \(web.path). Reinstall RustDB.")
        }

        // Test hooks (documented in RELEASE.md): isolate data/logs for automated checks.
        let env = ProcessInfo.processInfo.environment
        let dataDir: URL
        if let override = env["RUSTDB_STUDIO_DATA_DIR"], !override.isEmpty {
            dataDir = URL(fileURLWithPath: override, isDirectory: true)
        } else {
            let appSupport = try fm.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                        appropriateFor: nil, create: true)
            dataDir = appSupport.appendingPathComponent("RustDB", isDirectory: true)
        }
        let logDir: URL
        if let override = env["RUSTDB_STUDIO_LOG_DIR"], !override.isEmpty {
            logDir = URL(fileURLWithPath: override, isDirectory: true)
        } else {
            let library = try fm.url(for: .libraryDirectory, in: .userDomainMask,
                                     appropriateFor: nil, create: true)
            logDir = library.appendingPathComponent("Logs", isDirectory: true)
                .appendingPathComponent("RustDB", isDirectory: true)
        }
        try fm.createDirectory(at: dataDir, withIntermediateDirectories: true)
        try fm.createDirectory(at: logDir, withIntermediateDirectories: true)
        return StudioPaths(serverURL: server, cliURL: cli, webDirURL: web,
                           dataDirURL: dataDir, logDirURL: logDir)
    }
}

struct LauncherError: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
}

// MARK: - Logging

final class LogFile {
    private let handle: FileHandle?
    private let queue = DispatchQueue(label: "rustdb.log")

    init(url: URL) {
        let fm = FileManager.default
        if !fm.fileExists(atPath: url.path) {
            fm.createFile(atPath: url.path, contents: nil)
        }
        handle = try? FileHandle(forWritingTo: url)
        _ = try? handle?.seekToEnd()
    }

    func write(_ line: String) {
        let stamp = ISO8601DateFormatter().string(from: Date())
        let data = Data("[\(stamp)] \(line)\n".utf8)
        queue.async { [handle] in try? handle?.write(contentsOf: data) }
    }
}

// MARK: - Ports

/// Returns true when 127.0.0.1:port can currently be bound (no SO_REUSEADDR, so an
/// existing listener on the port, including on 0.0.0.0, makes this fail).
func loopbackPortIsFree(_ port: UInt16) -> Bool {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { return false }
    defer { close(fd) }
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = port.bigEndian
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")
    let result = withUnsafePointer(to: &addr) {
        $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
        }
    }
    return result == 0
}

/// Asks the kernel for an unused loopback port.
func ephemeralLoopbackPort() -> UInt16? {
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    guard fd >= 0 else { return nil }
    defer { close(fd) }
    var addr = sockaddr_in()
    addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
    addr.sin_family = sa_family_t(AF_INET)
    addr.sin_port = 0
    addr.sin_addr.s_addr = inet_addr("127.0.0.1")
    var len = socklen_t(MemoryLayout<sockaddr_in>.size)
    let ok = withUnsafeMutablePointer(to: &addr) { ptr -> Bool in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
            bind(fd, sa, len) == 0 && getsockname(fd, sa, &len) == 0
        }
    }
    return ok ? UInt16(bigEndian: addr.sin_port) : nil
}

func pickPort(excluding tried: Set<UInt16>) -> UInt16? {
    for port in UInt16(3030)...UInt16(3049) where !tried.contains(port) && loopbackPortIsFree(port) {
        return port
    }
    return ephemeralLoopbackPort()
}

// MARK: - Orphan handling

/// Executable path of a running process, or nil if it does not exist.
func executablePath(of pid: pid_t) -> String? {
    var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
    let length = proc_pidpath(pid, &buffer, UInt32(buffer.count))
    guard length > 0 else { return nil }
    return realPath(String(cString: buffer))
}

/// Canonical path via realpath(3) (Foundation's resolvingSymlinksInPath maps
/// /private/var to /var, which would not match kernel-reported paths).
func realPath(_ path: String) -> String {
    guard let resolved = realpath(path, nil) else { return path }
    defer { free(resolved) }
    return String(cString: resolved)
}

struct ServerRecord: Codable {
    let pid: Int32
    let executable: String
    let database: String
    let port: UInt16
}

// MARK: - Supervisor

enum ServerState: Equatable {
    case stopped
    case starting
    case running(URL)
    case failed(String)
}

final class ServerSupervisor {
    private let paths: StudioPaths
    private let log: LogFile
    private let serverLog: LogFile
    private var process: Process?
    private var generation = 0
    private var stopRequested = false
    private var stopCompletions: [() -> Void] = []
    private var stderrTail: [String] = []
    private var triedPorts: Set<UInt16> = []
    private var bindRetries = 0
    private var everRunning = false
    private(set) var databaseURL: URL

    var onStateChange: ((ServerState) -> Void)?
    private(set) var state: ServerState = .stopped {
        didSet {
            log.write("State: \(state)")
            onStateChange?(state)
        }
    }

    init(paths: StudioPaths, log: LogFile) {
        self.paths = paths
        self.log = log
        self.serverLog = LogFile(url: paths.serverLogURL)
        self.databaseURL = paths.studioDBURL
    }

    var isActive: Bool { process?.isRunning == true }

    /// Ensures the given database exists (creating an empty one with the bundled CLI
    /// only when the file is absent) and starts the server on it.
    func start(database: URL) {
        guard !isActive else { return }
        databaseURL = database
        triedPorts = []
        bindRetries = 0
        everRunning = false
        reapRecordedOrphan()
        state = .starting
        do {
            try ensureDatabaseExists(database)
        } catch {
            state = .failed("\(error)")
            return
        }
        launch()
    }

    private func ensureDatabaseExists(_ url: URL) throws {
        if FileManager.default.fileExists(atPath: url.path) { return }
        log.write("Creating empty database at \(url.path) with bundled rustdb-cli")
        let result = runCLI(["create", url.path])
        guard result.status == 0 else {
            throw LauncherError("Could not create the database at \(url.path):\n\(result.output)")
        }
    }

    /// Creates the sample database (seeded synthetic university data) only if absent.
    func ensureSampleDatabase() throws {
        let url = paths.sampleDBURL
        if FileManager.default.fileExists(atPath: url.path) { return }
        log.write("Creating sample university database at \(url.path)")
        let result = runCLI(["seed", url.path])
        guard result.status == 0 else {
            throw LauncherError("Could not create the sample database:\n\(result.output)")
        }
    }

    func runCLI(_ args: [String]) -> (status: Int32, output: String) {
        let p = Process()
        p.executableURL = paths.cliURL
        p.arguments = args
        p.currentDirectoryURL = paths.dataDirURL
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = pipe
        p.standardInput = FileHandle.nullDevice
        do {
            try p.run()
        } catch {
            return (-1, "Failed to run rustdb-cli: \(error)")
        }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        let text = String(decoding: data, as: UTF8.self)
        log.write("rustdb-cli \(args.joined(separator: " ")) -> \(p.terminationStatus)")
        return (p.terminationStatus, text)
    }

    private func launch() {
        guard let port = pickPort(excluding: triedPorts) else {
            state = .failed("No free loopback port was found for the RustDB server.")
            return
        }
        triedPorts.insert(port)
        generation += 1
        let gen = generation
        stopRequested = false
        stderrTail = []

        let p = Process()
        p.executableURL = paths.serverURL
        p.arguments = ["--db", databaseURL.path, "--port", String(port),
                       "--web-dir", paths.webDirURL.path]
        p.currentDirectoryURL = paths.dataDirURL
        p.standardInput = FileHandle.nullDevice
        let out = Pipe()
        let err = Pipe()
        p.standardOutput = out
        p.standardError = err

        // Finish handling only after the process exited AND both pipes hit EOF,
        // so the full stderr is available for the failure message.
        let group = DispatchGroup()
        group.enter(); group.enter(); group.enter()
        attach(out.fileHandleForReading, isStderr: false, gen: gen, group: group)
        attach(err.fileHandleForReading, isStderr: true, gen: gen, group: group)
        p.terminationHandler = { _ in group.leave() }
        group.notify(queue: .main) { [weak self] in self?.handleExit(p, gen: gen) }

        log.write("Starting rustdb-server on 127.0.0.1:\(port) with database \(databaseURL.path)")
        serverLog.write("---- launching rustdb-server port=\(port) db=\(databaseURL.path)")
        do {
            try p.run()
        } catch {
            group.leave() // the termination handler will never fire
            state = .failed("Could not launch rustdb-server: \(error)")
            return
        }
        process = p
        writeRecord(ServerRecord(pid: p.processIdentifier, executable: realPath(paths.serverURL.path),
                                 database: databaseURL.path, port: port))
    }

    private func attach(_ handle: FileHandle, isStderr: Bool, gen: Int, group: DispatchGroup) {
        var pending = Data()
        handle.readabilityHandler = { [weak self] h in
            let chunk = h.availableData
            if chunk.isEmpty {
                h.readabilityHandler = nil
                if !pending.isEmpty {
                    let line = String(decoding: pending, as: UTF8.self)
                    DispatchQueue.main.async { self?.handleLine(line, isStderr: isStderr, gen: gen) }
                }
                group.leave()
                return
            }
            pending.append(chunk)
            while let nl = pending.firstIndex(of: 0x0A) {
                let lineData = pending[pending.startIndex..<nl]
                pending.removeSubrange(pending.startIndex...nl)
                let line = String(decoding: lineData, as: UTF8.self)
                DispatchQueue.main.async { self?.handleLine(line, isStderr: isStderr, gen: gen) }
            }
        }
    }

    private func handleLine(_ line: String, isStderr: Bool, gen: Int) {
        serverLog.write((isStderr ? "stderr: " : "stdout: ") + line)
        guard gen == generation else { return }
        if isStderr {
            stderrTail.append(line)
            if stderrTail.count > 12 { stderrTail.removeFirst(stderrTail.count - 12) }
        }
        let marker = "RustDB Workbench running at "
        if !isStderr, let range = line.range(of: marker) {
            let urlText = line[range.upperBound...].trimmingCharacters(in: .whitespaces)
            if let url = URL(string: urlText), url.host == "127.0.0.1" {
                everRunning = true
                log.write("Server running at \(url.absoluteString)")
                state = .running(url)
            }
        }
    }

    private func handleExit(_ p: Process, gen: Int) {
        let status = p.terminationStatus
        let reason = p.terminationReason == .uncaughtSignal ? "signal \(status)" : "exit code \(status)"
        log.write("rustdb-server exited (\(reason))")
        serverLog.write("---- rustdb-server exited (\(reason))")
        guard gen == generation else { return }
        process = nil
        clearRecord()
        let completions = stopCompletions
        stopCompletions = []
        defer { completions.forEach { $0() } }

        if stopRequested {
            state = .stopped
            return
        }
        let tail = stderrTail.joined(separator: "\n")
        if tail.contains("currently open by another writer") {
            state = .failed("""
                The database is already open in another RustDB process (for example another \
                copy of RustDB.app, a rustdb-server, or the rustdb-cli REPL). RustDB allows one \
                writer at a time. Close the other process, then press Start Server.

                \(databaseURL.path)
                """)
            return
        }
        if tail.contains("Failed to bind") && !everRunning && bindRetries < 5 {
            bindRetries += 1
            log.write("Port was taken before the server could bind; retrying on another port")
            launch()
            return
        }
        let excerpt = tail.isEmpty ? "(no error output; see the server log)" : String(tail.suffix(900))
        state = .failed(everRunning
            ? "The RustDB server stopped unexpectedly (\(reason)).\n\n\(excerpt)"
            : "The RustDB server could not start (\(reason)).\n\n\(excerpt)")
    }

    /// Graceful stop: SIGINT (the server's clean-shutdown signal), then SIGTERM after
    /// 5 seconds, then SIGKILL after 3 more. Only the child we launched is signalled.
    func stop(completion: (() -> Void)? = nil) {
        guard let p = process, p.isRunning else {
            completion?()
            return
        }
        if let completion { stopCompletions.append(completion) }
        if stopRequested { return }
        stopRequested = true
        let gen = generation
        let pid = p.processIdentifier
        log.write("Stopping rustdb-server (pid \(pid)) with SIGINT")
        p.interrupt()
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
            guard let self, gen == self.generation, p.isRunning else { return }
            self.log.write("rustdb-server still running after 5s; sending SIGTERM")
            p.terminate()
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
                guard let self, gen == self.generation, p.isRunning else { return }
                self.log.write("rustdb-server still running after SIGTERM; sending SIGKILL")
                kill(pid, SIGKILL)
            }
        }
    }

    // A record of the running child lets the next launch stop a server orphaned by a
    // force-quit launcher. It is only acted on when the recorded pid is still running
    // the exact recorded helper executable.
    private func writeRecord(_ record: ServerRecord) {
        if let data = try? JSONEncoder().encode(record) {
            try? data.write(to: paths.pidRecordURL, options: .atomic)
        }
    }

    private func clearRecord() {
        try? FileManager.default.removeItem(at: paths.pidRecordURL)
    }

    private func reapRecordedOrphan() {
        guard let data = try? Data(contentsOf: paths.pidRecordURL),
              let record = try? JSONDecoder().decode(ServerRecord.self, from: data) else { return }
        defer { clearRecord() }
        guard record.pid > 1, record.pid != getpid(),
              let exe = executablePath(of: record.pid),
              exe == realPath(record.executable),
              exe.hasSuffix("/Contents/Helpers/rustdb-server") else { return }
        log.write("Found rustdb-server pid \(record.pid) left by a previous launcher session; stopping it")
        kill(record.pid, SIGINT)
        for _ in 0..<50 {
            if executablePath(of: record.pid) != exe { return }
            usleep(100_000)
        }
        kill(record.pid, SIGTERM)
        usleep(500_000)
    }
}

// MARK: - UI

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var window: NSWindow!
    private var paths: StudioPaths!
    private var log: LogFile!
    private var supervisor: ServerSupervisor!
    private var openedBrowserOnce = false
    private var signalSources: [DispatchSourceSignal] = []

    private let statusDot = NSTextField(labelWithString: "●")
    private let statusLabel = NSTextField(wrappingLabelWithString: "")
    private let dbLabel = NSTextField(wrappingLabelWithString: "")
    private let openButton = NSButton(title: "Open Studio", target: nil, action: nil)
    private let toggleButton = NSButton(title: "Stop Server", target: nil, action: nil)
    private let revealButton = NSButton(title: "Reveal Database in Finder", target: nil, action: nil)
    private let sampleButton = NSButton(title: "Use Sample University Database", target: nil, action: nil)
    private let cliPathField = NSTextField(labelWithString: "")
    private let noticeLabel = NSTextField(wrappingLabelWithString: "")

    private var noBrowser: Bool {
        ProcessInfo.processInfo.environment["RUSTDB_STUDIO_NO_BROWSER"] == "1"
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        installSignalHandlers()
        do {
            paths = try StudioPaths.resolve()
        } catch {
            fatalAlert("RustDB cannot start", "\(error)")
            return
        }
        log = LogFile(url: paths.launcherLogURL)
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
        log.write("RustDB launcher \(version) starting from \(Bundle.main.bundlePath)")
        supervisor = ServerSupervisor(paths: paths, log: log)
        supervisor.onStateChange = { [weak self] state in self?.render(state) }
        buildWindow(version: version)
        render(.stopped)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        supervisor.start(database: paths.studioDBURL)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window?.makeKeyAndOrderFront(nil)
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let supervisor, supervisor.isActive else { return .terminateNow }
        supervisor.stop {
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        // Safety net: never hang quit forever.
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) {
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    /// SIGTERM/SIGINT/SIGHUP to the launcher go through the normal quit path so the
    /// child server is stopped too.
    private func installSignalHandlers() {
        for sig in [SIGTERM, SIGINT, SIGHUP] {
            signal(sig, SIG_IGN)
            let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
            source.setEventHandler {
                // Let AppKit service the main queue while it waits for the server to exit.
                RunLoop.main.perform(inModes: [.common]) { NSApp.terminate(nil) }
            }
            source.resume()
            signalSources.append(source)
        }
    }

    // MARK: Rendering

    private func render(_ state: ServerState) {
        guard window != nil else { return }
        dbLabel.stringValue = supervisor.databaseURL.path
        let usingSample = supervisor.databaseURL == paths.sampleDBURL
        sampleButton.title = usingSample ? "Use Studio Database" : "Use Sample University Database"
        switch state {
        case .stopped:
            statusDot.textColor = .secondaryLabelColor
            statusLabel.stringValue = "Stopped"
            toggleButton.title = "Start Server"
            openButton.isEnabled = false
            toggleButton.isEnabled = true
            sampleButton.isEnabled = true
        case .starting:
            statusDot.textColor = .systemOrange
            statusLabel.stringValue = "Starting…"
            toggleButton.title = "Stop Server"
            openButton.isEnabled = false
            toggleButton.isEnabled = true
            sampleButton.isEnabled = false
        case .running(let url):
            statusDot.textColor = .systemGreen
            statusLabel.stringValue = "Running at \(url.absoluteString)"
            toggleButton.title = "Stop Server"
            openButton.isEnabled = true
            toggleButton.isEnabled = true
            sampleButton.isEnabled = true
            if !openedBrowserOnce {
                openedBrowserOnce = true
                if !noBrowser {
                    log.write("Opening Studio in the default browser: \(url.absoluteString)")
                    NSWorkspace.shared.open(url)
                }
            }
        case .failed(let message):
            statusDot.textColor = .systemRed
            statusLabel.stringValue = "Failed: \(message)"
            toggleButton.title = "Restart Server"
            openButton.isEnabled = false
            toggleButton.isEnabled = true
            sampleButton.isEnabled = true
        }
    }

    // MARK: Actions

    @objc private func openStudio(_ sender: Any?) {
        if case .running(let url) = supervisor.state {
            log.write("Open Studio pressed: \(url.absoluteString)")
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func toggleServer(_ sender: Any?) {
        if supervisor.isActive {
            toggleButton.isEnabled = false
            supervisor.stop()
        } else {
            supervisor.start(database: supervisor.databaseURL)
        }
    }

    @objc private func revealDatabase(_ sender: Any?) {
        let url = supervisor.databaseURL
        if FileManager.default.fileExists(atPath: url.path) {
            NSWorkspace.shared.activateFileViewerSelecting([url])
        } else {
            NSWorkspace.shared.open(paths.dataDirURL)
        }
    }

    @objc private func toggleSample(_ sender: Any?) {
        let target: URL
        if supervisor.databaseURL == paths.sampleDBURL {
            target = paths.studioDBURL
        } else {
            let exists = FileManager.default.fileExists(atPath: paths.sampleDBURL.path)
            if !exists {
                let alert = NSAlert()
                alert.messageText = "Create the sample university database?"
                alert.informativeText = """
                    This creates a separate file with synthetic demo data:
                    \(paths.sampleDBURL.path)

                    Your Studio database (\(paths.studioDBURL.lastPathComponent)) is not changed.
                    """
                alert.addButton(withTitle: "Create Sample Database")
                alert.addButton(withTitle: "Cancel")
                guard alert.runModal() == .alertFirstButtonReturn else { return }
            }
            target = paths.sampleDBURL
        }
        sampleButton.isEnabled = false
        let switchTo = { [weak self] in
            guard let self else { return }
            if target == self.paths.sampleDBURL {
                do { try self.supervisor.ensureSampleDatabase() } catch {
                    self.render(.failed("\(error)"))
                    return
                }
            }
            self.openedBrowserOnce = true // do not pop a new tab; the user can press Open Studio
            self.supervisor.start(database: target)
        }
        if supervisor.isActive { supervisor.stop(completion: switchTo) } else { switchTo() }
    }

    @objc private func copyCLIPath(_ sender: Any?) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(paths.cliURL.path, forType: .string)
    }

    @objc private func installCLILink(_ sender: Any?) {
        let binDir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".local/bin", isDirectory: true)
        let link = binDir.appendingPathComponent("rustdb-cli")
        let alert = NSAlert()
        alert.messageText = "Create a rustdb-cli link in ~/.local/bin?"
        alert.informativeText = """
            This creates a symbolic link:
            \(link.path)
            → \(paths.cliURL.path)

            No administrator rights are used and your shell configuration is not changed. \
            If ~/.local/bin is not on your PATH, add it yourself. Remove the link at any time \
            by deleting the file. If you move or delete RustDB.app, the link stops working.
            """
        alert.addButton(withTitle: "Create Link")
        alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        let fm = FileManager.default
        do {
            try fm.createDirectory(at: binDir, withIntermediateDirectories: true)
            if let existing = try? fm.destinationOfSymbolicLink(atPath: link.path) {
                if existing == paths.cliURL.path {
                    info("Link already installed", link.path)
                    return
                }
                let replace = NSAlert()
                replace.messageText = "Replace the existing rustdb-cli link?"
                replace.informativeText = "\(link.path) currently points to:\n\(existing)"
                replace.addButton(withTitle: "Replace Link")
                replace.addButton(withTitle: "Cancel")
                guard replace.runModal() == .alertFirstButtonReturn else { return }
                try fm.removeItem(at: link)
            } else if fm.fileExists(atPath: link.path) {
                info("Not changed", "\(link.path) already exists and is not a symbolic link. RustDB will not overwrite it.")
                return
            }
            try fm.createSymbolicLink(atPath: link.path, withDestinationPath: paths.cliURL.path)
            log.write("Installed CLI link \(link.path) -> \(paths.cliURL.path)")
            info("Link created", "\(link.path)\n\nTry: rustdb-cli --version")
        } catch {
            info("Could not create the link", "\(error)")
        }
    }

    @objc private func openLogs(_ sender: Any?) {
        NSWorkspace.shared.open(paths.logDirURL)
    }

    private func info(_ title: String, _ text: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.runModal()
    }

    private func fatalAlert(_ title: String, _ text: String) {
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = title
        alert.informativeText = text
        alert.addButton(withTitle: "Quit")
        alert.runModal()
        NSApp.terminate(nil)
    }

    // MARK: Layout

    private func buildWindow(version: String) {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 560, height: 420),
                          styleMask: [.titled, .closable, .miniaturizable],
                          backing: .buffered, defer: false)
        window.title = "RustDB"
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.center()

        let title = NSTextField(labelWithString: "RustDB Studio")
        title.font = .boldSystemFont(ofSize: 18)
        let subtitle = NSTextField(labelWithString: "Version \(version) · local server on 127.0.0.1 only")
        subtitle.textColor = .secondaryLabelColor

        statusDot.font = .systemFont(ofSize: 14)
        statusLabel.isSelectable = true
        statusLabel.preferredMaxLayoutWidth = 480
        let statusRow = NSStackView(views: [statusDot, statusLabel])
        statusRow.alignment = .firstBaseline
        statusRow.spacing = 6

        let dbTitle = sectionLabel("Database")
        dbLabel.isSelectable = true
        dbLabel.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        dbLabel.preferredMaxLayoutWidth = 500

        for (button, action) in [(openButton, #selector(openStudio(_:))),
                                 (toggleButton, #selector(toggleServer(_:))),
                                 (revealButton, #selector(revealDatabase(_:))),
                                 (sampleButton, #selector(toggleSample(_:)))] {
            button.target = self
            button.action = action
            button.bezelStyle = .rounded
        }
        openButton.keyEquivalent = "\r"
        let buttons = NSStackView(views: [openButton, toggleButton, revealButton])
        buttons.spacing = 8

        let cliTitle = sectionLabel("Command line")
        let cliText = NSTextField(wrappingLabelWithString:
            "The bundled rustdb-cli works on any .rdb file, e.g. rustdb-cli exec <db> \"SELECT …\". " +
            "RustDB allows one writer per database, so stop the server before using the CLI on the " +
            "database the Studio has open.")
        cliText.preferredMaxLayoutWidth = 500
        cliPathField.stringValue = paths.cliURL.path
        cliPathField.isSelectable = true
        cliPathField.font = .monospacedSystemFont(ofSize: 11, weight: .regular)
        cliPathField.lineBreakMode = .byTruncatingMiddle
        cliPathField.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let copyButton = NSButton(title: "Copy Path", target: self, action: #selector(copyCLIPath(_:)))
        let linkButton = NSButton(title: "Install Link in ~/.local/bin…", target: self,
                                  action: #selector(installCLILink(_:)))
        let cliButtons = NSStackView(views: [copyButton, linkButton])
        cliButtons.spacing = 8

        let logsButton = NSButton(title: "Open Logs Folder", target: self, action: #selector(openLogs(_:)))
        let logsLabel = NSTextField(labelWithString: "Logs: \(paths.logDirURL.path)")
        logsLabel.textColor = .secondaryLabelColor
        logsLabel.font = .systemFont(ofSize: 11)
        logsLabel.lineBreakMode = .byTruncatingMiddle
        logsLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let logsRow = NSStackView(views: [logsLabel, logsButton])
        logsRow.spacing = 8

        let bundlePath = Bundle.main.bundlePath
        noticeLabel.textColor = .systemOrange
        noticeLabel.preferredMaxLayoutWidth = 500
        if bundlePath.hasPrefix("/Volumes/") || bundlePath.contains("/AppTranslocation/") {
            noticeLabel.stringValue = "RustDB is running from the disk image or a temporary location. " +
                "Drag RustDB to your Applications folder and open it from there."
        } else {
            noticeLabel.isHidden = true
        }

        let stack = NSStackView(views: [title, subtitle, noticeLabel, statusRow, dbTitle, dbLabel,
                                        buttons, sampleButton, separator(), cliTitle, cliText,
                                        cliPathField, cliButtons, separator(), logsRow])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 8
        stack.edgeInsets = NSEdgeInsets(top: 18, left: 20, bottom: 18, right: 20)
        stack.setCustomSpacing(14, after: subtitle)
        stack.setCustomSpacing(14, after: statusRow)
        stack.translatesAutoresizingMaskIntoConstraints = false

        let content = NSView()
        content.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            stack.topAnchor.constraint(equalTo: content.topAnchor),
            stack.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            content.widthAnchor.constraint(equalToConstant: 560),
        ])
        window.contentView = content
    }

    private func sectionLabel(_ text: String) -> NSTextField {
        let label = NSTextField(labelWithString: text)
        label.font = .boldSystemFont(ofSize: 12)
        return label
    }

    private func separator() -> NSView {
        let box = NSBox()
        box.boxType = .separator
        box.translatesAutoresizingMaskIntoConstraints = false
        box.widthAnchor.constraint(equalToConstant: 520).isActive = true
        return box
    }

    private func buildMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About RustDB", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide RustDB", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit RustDB", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        let editItem = NSMenuItem()
        main.addItem(editItem)
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu

        let windowItem = NSMenuItem()
        main.addItem(windowItem)
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowItem.submenu = windowMenu
        NSApp.mainMenu = main
        NSApp.windowsMenu = windowMenu
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
