// Minimal Chrome DevTools Protocol driver for local browser QA.
// Zero dependencies: uses Node's built-in fetch and WebSocket against any installed
// Chromium-family browser (Chrome, Chromium, Brave, Edge). Set BROWSER_BIN to override.
// Set BROWSER_SOFTWARE_WEBGL=1 to use SwiftShader on a runner without a GPU.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function findBrowser() {
  const bin = process.env.BROWSER_BIN || CANDIDATES.find((p) => fs.existsSync(p));
  if (!bin) throw new Error("No Chromium-family browser found. Set BROWSER_BIN.");
  fs.accessSync(bin, fs.constants.X_OK);
  return bin;
}

class Session {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} ${msg.error.data || ""}`));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) || []) fn(msg.params);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  once(method, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Timed out waiting for ${method}`)), timeoutMs);
      const fn = (p) => {
        clearTimeout(t);
        const list = this.listeners.get(method) || [];
        list.splice(list.indexOf(fn), 1);
        resolve(p);
      };
      this.on(method, fn);
    });
  }
}

export class Page {
  constructor(session) {
    this.s = session;
    this.consoleErrors = [];
    this.gpuWarnings = [];
    this.failedRequests = [];
    this.cspViolations = [];
    session.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error" || p.type === "warning") {
        this.consoleErrors.push(p.args.map((a) => a.value ?? a.description ?? "").join(" "));
      }
    });
    session.on("Runtime.exceptionThrown", (p) => {
      this.consoleErrors.push(`Exception: ${p.exceptionDetails?.exception?.description || p.exceptionDetails?.text}`);
    });
    session.on("Log.entryAdded", (p) => {
      if (p.entry.level === "error" || p.entry.level === "warning") {
        const text = `${p.entry.source}: ${p.entry.text} ${p.entry.url || ""}`.trim();
        if (p.entry.level === "warning" && p.entry.source === "rendering" &&
          /GPU stall due to ReadPixels|Automatic fallback to software WebGL has been deprecated/.test(p.entry.text)) {
          this.gpuWarnings.push(text);
          return;
        }
        if (/Content Security Policy|Refused to/i.test(p.entry.text)) this.cspViolations.push(text);
        this.consoleErrors.push(text);
      }
    });
    session.on("Network.loadingFailed", (p) => {
      if (!p.canceled) this.failedRequests.push(`${p.errorText} ${p.requestId}`);
    });
    session.on("Network.responseReceived", (p) => {
      if (p.response.status >= 400 && !p.response.url.endsWith("/favicon.ico")) {
        this.failedRequests.push(`${p.response.status} ${p.response.url}`);
      }
    });
  }

  async init() {
    await Promise.all([
      this.s.send("Page.enable"),
      this.s.send("Runtime.enable"),
      this.s.send("Log.enable"),
      this.s.send("Network.enable"),
    ]);
  }

  resetLogs() {
    this.consoleErrors = [];
    this.gpuWarnings = [];
    this.failedRequests = [];
    this.cspViolations = [];
  }

  async viewport(width, height, { mobile = false } = {}) {
    await this.s.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
    await this.s.send("Emulation.setTouchEmulationEnabled", { enabled: mobile });
  }

  async media({ colorScheme = "light", reducedMotion = "no-preference" } = {}) {
    await this.s.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-color-scheme", value: colorScheme },
        { name: "prefers-reduced-motion", value: reducedMotion },
      ],
    });
  }

  async goto(url, { settleMs = 350 } = {}) {
    const loaded = this.s.once("Page.loadEventFired", 20000);
    const res = await this.s.send("Page.navigate", { url });
    if (res.errorText) throw new Error(`Navigation failed: ${res.errorText}`);
    await loaded;
    await this.eval(`Promise.all([...document.images].filter((img) => getComputedStyle(img).display !== "none").map((img) => img.decode ? img.decode().catch(() => {}) : Promise.resolve()))`).catch(() => {});
    await sleep(settleMs);
  }

  async eval(expression, { awaitPromise = true } = {}) {
    const r = await this.s.send("Runtime.evaluate", {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error(`eval failed: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    }
    return r.result.value;
  }

  async key(key, { shift = false, meta = false } = {}) {
    const codes = {
      Tab: { code: "Tab", keyCode: 9 },
      Enter: { code: "Enter", keyCode: 13 },
      Escape: { code: "Escape", keyCode: 27 },
      ArrowDown: { code: "ArrowDown", keyCode: 40 },
      ArrowUp: { code: "ArrowUp", keyCode: 38 },
      ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
      ArrowRight: { code: "ArrowRight", keyCode: 39 },
      " ": { code: "Space", keyCode: 32 },
      "/": { code: "Slash", keyCode: 191 },
      k: { code: "KeyK", keyCode: 75 },
    };
    const info = codes[key] || { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0) };
    const modifiers = (shift ? 8 : 0) | (meta ? 4 : 0);
    const text = key.length === 1 ? key : key === "Enter" ? "\r" : undefined;
    await this.s.send("Input.dispatchKeyEvent", {
      type: text ? "keyDown" : "rawKeyDown",
      key,
      code: info.code,
      windowsVirtualKeyCode: info.keyCode,
      modifiers,
      text,
    });
    await this.s.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code: info.code,
      windowsVirtualKeyCode: info.keyCode,
      modifiers,
    });
    await sleep(60);
  }

  async type(text) {
    await this.s.send("Input.insertText", { text });
    await sleep(120);
  }

  async click(selector) {
    const box = await this.eval(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: "center", behavior: "instant" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (!box) throw new Error(`click: no element for ${selector}`);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
      await this.s.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: 1 });
    }
    await sleep(150);
  }

  async screenshot(file, { fullPage = true } = {}) {
    let clip;
    if (fullPage) {
      const { contentSize } = await this.s.send("Page.getLayoutMetrics");
      clip = { x: 0, y: 0, width: contentSize.width, height: Math.min(contentSize.height, 16000), scale: 1 };
    }
    const r = await this.s.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: fullPage,
      ...(clip ? { clip } : {}),
    });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    return file;
  }
}

export async function launchBrowser({ port = 9333 } = {}) {
  const bin = findBrowser();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "rustdb-qa-"));
  const graphicsFlags = process.env.BROWSER_SOFTWARE_WEBGL === "1" ? ["--use-gl=angle", "--use-angle=swiftshader"] : [];
  const proc = spawn(
    bin,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-dev-shm-usage",
      "--hide-scrollbars",
      ...graphicsFlags,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] }
  );
  let stderr = "";
  let spawnError;
  proc.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  proc.once("error", (error) => { spawnError = error; });

  let version;
  for (let i = 0; i < 200 && !spawnError && proc.exitCode === null && proc.signalCode === null; i++) {
    try {
      version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      break;
    } catch {
      await sleep(150);
    }
  }
  if (!version) {
    await close();
    const detail = spawnError?.message || stderr.trim();
    throw new Error(`${bin} did not expose a DevTools endpoint.${detail ? `\n${detail}` : ""}`);
  }

  async function newPage() {
    const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });
    const page = new Page(new Session(ws));
    await page.init();
    return page;
  }

  async function close() {
    if (!spawnError && proc.exitCode === null && proc.signalCode === null) {
      const exited = new Promise((resolve) => proc.once("exit", resolve));
      proc.kill();
      await Promise.race([exited, sleep(3000)]);
    }
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* the browser may still hold profile files briefly; the OS temp dir is cleaned later */
    }
  }

  return { newPage, close, browser: version.Browser };
}
