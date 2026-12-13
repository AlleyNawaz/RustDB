//! RustDB benchmark harness, result schema `rustdb-bench-result/v1`.
//!
//! Usage (from the repository root):
//!
//! ```text
//! cargo run --release --example bench_harness -p rustdb-engine -- [output-root]
//! BENCH_SMOKE=1 cargo run --release --example bench_harness -p rustdb-engine -- [output-root]
//! ```
//!
//! Each run writes `<output-root>/<run_id>/results.json` plus one raw latency sample file per
//! workload repetition under `<output-root>/<run_id>/samples/`. The schema is documented in
//! `benchmarks/schema/result-v1.md`; `scripts/bench/validate.mjs` checks it.
//!
//! The harness has no dependencies beyond the engine and `tempfile` (already a dev-dependency):
//! JSON output, SHA-256 and UTC timestamp formatting are implemented below.

use rustdb_engine::{Engine, MemoryStore, NativeFileStore, QueryResult, StorageBackend, Value};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tempfile::{TempDir, tempdir};

const SCHEMA_VERSION: &str = "rustdb-bench-result/v1";
const SEED: u64 = 2026_1212;
const DATASET_ROWS: i64 = 1_000;
const REPETITIONS: usize = 5;
const HARNESS_PATH: &str = "crates/engine/examples/bench_harness.rs";
const MAX_FAILURE_EXAMPLES: usize = 5;

// ---------------------------------------------------------------------------------------------
// Minimal JSON value + pretty printer (keeps the harness dependency-free).
// ---------------------------------------------------------------------------------------------

enum J {
    Null,
    Bool(bool),
    U(u64),
    F(f64, usize),
    S(String),
    A(Vec<J>),
    O(Vec<(String, J)>),
}

fn o(pairs: Vec<(&str, J)>) -> J {
    J::O(pairs.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

fn s(v: impl Into<String>) -> J {
    J::S(v.into())
}

fn strs<I: IntoIterator<Item = T>, T: Into<String>>(items: I) -> J {
    J::A(items.into_iter().map(|x| J::S(x.into())).collect())
}

/// Pushes `key: value` when known, or `key: null` plus `key_null_reason` when not.
fn push_opt(pairs: &mut Vec<(String, J)>, key: &str, value: Result<J, String>) {
    match value {
        Ok(v) => pairs.push((key.to_string(), v)),
        Err(reason) => {
            pairs.push((key.to_string(), J::Null));
            pairs.push((format!("{key}_null_reason"), J::S(reason)));
        }
    }
}

fn json_escape(s: &str, out: &mut String) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

impl J {
    fn is_scalar(&self) -> bool {
        !matches!(self, J::A(_) | J::O(_))
    }

    fn write(&self, out: &mut String, indent: usize) {
        match self {
            J::Null => out.push_str("null"),
            J::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
            J::U(n) => out.push_str(&n.to_string()),
            J::F(x, decimals) => {
                assert!(x.is_finite(), "refusing to serialize non-finite number {x}");
                out.push_str(&format!("{x:.decimals$}"));
            }
            J::S(v) => json_escape(v, out),
            J::A(items) => {
                if items.is_empty() {
                    out.push_str("[]");
                } else if items.iter().all(J::is_scalar) {
                    out.push('[');
                    for (i, it) in items.iter().enumerate() {
                        if i > 0 {
                            out.push_str(", ");
                        }
                        it.write(out, indent);
                    }
                    out.push(']');
                } else {
                    out.push_str("[\n");
                    for (i, it) in items.iter().enumerate() {
                        out.push_str(&"  ".repeat(indent + 1));
                        it.write(out, indent + 1);
                        if i + 1 < items.len() {
                            out.push(',');
                        }
                        out.push('\n');
                    }
                    out.push_str(&"  ".repeat(indent));
                    out.push(']');
                }
            }
            J::O(pairs) => {
                if pairs.is_empty() {
                    out.push_str("{}");
                    return;
                }
                out.push_str("{\n");
                for (i, (k, v)) in pairs.iter().enumerate() {
                    out.push_str(&"  ".repeat(indent + 1));
                    json_escape(k, out);
                    out.push_str(": ");
                    v.write(out, indent + 1);
                    if i + 1 < pairs.len() {
                        out.push(',');
                    }
                    out.push('\n');
                }
                out.push_str(&"  ".repeat(indent));
                out.push('}');
            }
        }
    }

    fn to_pretty(&self) -> String {
        let mut out = String::new();
        self.write(&mut out, 0);
        out.push('\n');
        out
    }
}

// ---------------------------------------------------------------------------------------------
// SHA-256 (FIPS 180-4), self-tested at startup.
// ---------------------------------------------------------------------------------------------

const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

fn sha256_hex(data: &[u8]) -> String {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    let mut w = [0u32; 64];
    for chunk in msg.as_chunks::<64>().0 {
        for (i, word) in chunk.as_chunks::<4>().0.iter().enumerate() {
            w[i] = u32::from_be_bytes(*word);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for (k, wi) in SHA256_K.iter().zip(w.iter()) {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let t1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(*k)
                .wrapping_add(*wi);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        for (slot, v) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *slot = slot.wrapping_add(v);
        }
    }
    h.iter().map(|x| format!("{x:08x}")).collect()
}

fn sha256_self_test() {
    assert_eq!(
        sha256_hex(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    assert_eq!(
        sha256_hex(b""),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
    assert_eq!(
        sha256_hex(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
        "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
    );
}

// ---------------------------------------------------------------------------------------------
// Time, process and environment helpers.
// ---------------------------------------------------------------------------------------------

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Returns (ISO-8601 UTC timestamp, compact timestamp for run ids).
fn utc_now() -> (String, String) {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock before 1970")
        .as_secs() as i64;
    let (y, m, d) = civil_from_days(secs.div_euclid(86_400));
    let rem = secs.rem_euclid(86_400);
    let (hh, mm, ss) = (rem / 3_600, (rem % 3_600) / 60, rem % 60);
    (
        format!("{y:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z"),
        format!("{y:04}{m:02}{d:02}T{hh:02}{mm:02}{ss:02}Z"),
    )
}

fn cmd(program: &str, args: &[&str]) -> Result<String, String> {
    match Command::new(program).args(args).output() {
        // trim_end only: `git status --porcelain` lines start with a significant space.
        Ok(out) if out.status.success() => {
            Ok(String::from_utf8_lossy(&out.stdout).trim_end().to_string())
        }
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr);
            let stdout = String::from_utf8_lossy(&out.stdout);
            let detail = format!("{} {}", stdout.trim(), stderr.trim());
            Err(format!(
                "`{program} {}` exited with {}: {}",
                args.join(" "),
                out.status,
                detail.trim().chars().take(200).collect::<String>()
            ))
        }
        Err(e) => Err(format!("could not run `{program}`: {e}")),
    }
}

fn file_sha256(path: &Path) -> Result<String, String> {
    fs::read(path)
        .map(|b| sha256_hex(&b))
        .map_err(|e| format!("could not read {}: {e}", path.display()))
}

fn sysctl(name: &str) -> Result<String, String> {
    if cfg!(target_os = "macos") {
        cmd("sysctl", &["-n", name])
    } else {
        Err(format!("sysctl {name} is only collected on macOS"))
    }
}

fn sysctl_u64(name: &str) -> Result<u64, String> {
    sysctl(name)?
        .trim()
        .parse::<u64>()
        .map_err(|e| format!("could not parse sysctl {name}: {e}"))
}

fn read_proc_field(path: &str, prefix: &str) -> Result<String, String> {
    let text = fs::read_to_string(path).map_err(|e| format!("could not read {path}: {e}"))?;
    text.lines()
        .find(|l| l.starts_with(prefix))
        .and_then(|l| l.split_once(':').map(|(_, v)| v.trim().to_string()))
        .ok_or_else(|| format!("{prefix} not found in {path}"))
}

fn load_average() -> Result<J, String> {
    if cfg!(target_os = "macos") {
        sysctl("vm.loadavg").map(s)
    } else {
        fs::read_to_string("/proc/loadavg")
            .map(|t| s(t.trim()))
            .map_err(|e| format!("could not read /proc/loadavg: {e}"))
    }
}

fn power_source() -> Result<J, String> {
    if !cfg!(target_os = "macos") {
        return Err("power source is only collected on macOS (pmset)".into());
    }
    let out = cmd("pmset", &["-g", "batt"])?;
    out.lines()
        .next()
        .map(|l| s(l.trim()))
        .ok_or_else(|| "pmset -g batt returned no output".into())
}

fn thermal_state() -> Result<J, String> {
    if !cfg!(target_os = "macos") {
        return Err("thermal state is only collected on macOS (pmset -g therm)".into());
    }
    let out = cmd("pmset", &["-g", "therm"])?;
    if out.to_ascii_lowercase().contains("error") {
        return Err(format!(
            "pmset -g therm reported an error: {}",
            out.replace('\n', " ")
        ));
    }
    Ok(s(out.replace('\n', " ")))
}

fn os_info() -> Vec<(String, J)> {
    let mut p = Vec::new();
    if cfg!(target_os = "macos") {
        push_opt(&mut p, "os_name", cmd("sw_vers", &["-productName"]).map(s));
        push_opt(
            &mut p,
            "os_version",
            cmd("sw_vers", &["-productVersion"]).map(s),
        );
        push_opt(
            &mut p,
            "os_build",
            cmd("sw_vers", &["-buildVersion"]).map(s),
        );
    } else {
        push_opt(&mut p, "os_name", Ok(s(env::consts::OS)));
        push_opt(
            &mut p,
            "os_version",
            read_proc_field("/etc/os-release", "PRETTY_NAME")
                .or_else(|_| {
                    fs::read_to_string("/etc/os-release")
                        .map_err(|e| e.to_string())
                        .and_then(|t| {
                            t.lines()
                                .find_map(|l| l.strip_prefix("PRETTY_NAME="))
                                .map(|v| v.trim_matches('"').to_string())
                                .ok_or_else(|| "PRETTY_NAME missing".to_string())
                        })
                })
                .map(s),
        );
        push_opt(
            &mut p,
            "os_build",
            Err("no separate OS build identifier on this platform".into()),
        );
    }
    push_opt(&mut p, "kernel", cmd("uname", &["-srv"]).map(s));
    p
}

fn cpu_and_memory() -> Vec<(String, J)> {
    let mut p = Vec::new();
    let cpu = if cfg!(target_os = "macos") {
        sysctl("machdep.cpu.brand_string")
    } else {
        read_proc_field("/proc/cpuinfo", "model name")
    };
    push_opt(&mut p, "cpu_model", cpu.map(s));
    push_opt(&mut p, "architecture", Ok(s(env::consts::ARCH)));
    let logical = if cfg!(target_os = "macos") {
        sysctl_u64("hw.logicalcpu")
    } else {
        std::thread::available_parallelism()
            .map(|n| n.get() as u64)
            .map_err(|e| e.to_string())
    };
    push_opt(&mut p, "logical_cores", logical.map(J::U));
    push_opt(
        &mut p,
        "physical_cores",
        sysctl_u64("hw.physicalcpu").map(J::U),
    );
    push_opt(
        &mut p,
        "performance_cores",
        sysctl_u64("hw.perflevel0.logicalcpu").map(J::U),
    );
    push_opt(
        &mut p,
        "efficiency_cores",
        sysctl_u64("hw.perflevel1.logicalcpu").map(J::U),
    );
    let ram = if cfg!(target_os = "macos") {
        sysctl_u64("hw.memsize")
    } else {
        read_proc_field("/proc/meminfo", "MemTotal").and_then(|v| {
            v.trim_end_matches("kB")
                .trim()
                .parse::<u64>()
                .map(|kb| kb * 1024)
                .map_err(|e| e.to_string())
        })
    };
    push_opt(&mut p, "ram_bytes", ram.map(J::U));
    p
}

fn storage_info(dir: &Path) -> J {
    let mut p = Vec::new();
    let dir_str = dir.display().to_string();
    p.push(("benchmark_directory".to_string(), s(&dir_str)));
    p.push((
        "benchmark_directory_note".to_string(),
        s("tempfile::tempdir() under the OS temp directory; all .rdb files are created there and removed at exit"),
    ));
    let df = cmd("df", &["-P", "-k", &dir_str]);
    let parsed = df.as_ref().map_err(|e| e.clone()).and_then(|text| {
        let line = text.lines().nth(1).ok_or("df returned no data line")?;
        let f: Vec<&str> = line.split_whitespace().collect();
        if f.len() < 6 {
            return Err(format!("unexpected df output: {line}"));
        }
        Ok((
            f[0].to_string(),
            f[5..].join(" "),
            f[3].parse::<u64>().map(|k| k * 1024).ok(),
            f[4].trim_end_matches('%').parse::<u64>().ok(),
        ))
    });
    match parsed {
        Ok((device, mount_point, avail, used_pct)) => {
            let mount = cmd("mount", &[]).unwrap_or_default();
            let fs_desc = mount
                .lines()
                .find(|l| l.starts_with(&format!("{device} on {mount_point} ")))
                .and_then(|l| {
                    if let Some((_, rest)) = l.split_once(" type ") {
                        Some(rest.to_string())
                    } else {
                        l.rsplit_once('(')
                            .map(|(_, r)| r.trim_end_matches(')').to_string())
                    }
                });
            p.push(("filesystem_device".to_string(), s(&device)));
            p.push(("mount_point".to_string(), s(&mount_point)));
            push_opt(
                &mut p,
                "filesystem_type_and_flags",
                fs_desc
                    .map(s)
                    .ok_or_else(|| "device not found in `mount` output".to_string()),
            );
            push_opt(
                &mut p,
                "available_bytes",
                avail
                    .map(J::U)
                    .ok_or_else(|| "df available column unparsable".into()),
            );
            push_opt(
                &mut p,
                "capacity_used_percent",
                used_pct
                    .map(J::U)
                    .ok_or_else(|| "df capacity column unparsable".into()),
            );
        }
        Err(e) => {
            for key in [
                "filesystem_device",
                "mount_point",
                "filesystem_type_and_flags",
                "available_bytes",
                "capacity_used_percent",
            ] {
                push_opt(&mut p, key, Err(e.clone()));
            }
        }
    }
    push_opt(
        &mut p,
        "device_model",
        Err("not collected: the harness does not query diskutil/system_profiler for the physical device model or interface".into()),
    );
    J::O(p)
}

/// Smallest non-zero difference between consecutive `Instant::now()` readings.
fn timer_resolution() -> (u64, u64) {
    let mut min_nonzero = u64::MAX;
    let mut deltas = Vec::with_capacity(20_000);
    for _ in 0..20_000 {
        let a = Instant::now();
        let b = Instant::now();
        let d = b.duration_since(a).as_nanos() as u64;
        if d > 0 {
            min_nonzero = min_nonzero.min(d);
        }
        deltas.push(d);
    }
    deltas.sort_unstable();
    (min_nonzero, deltas[deltas.len() / 2])
}

// ---------------------------------------------------------------------------------------------
// Statistics.
// ---------------------------------------------------------------------------------------------

/// Nearest-rank percentile: rank = ceil(p/100 * N) (1-based), clamped to [1, N].
fn nearest_rank(sorted: &[u64], p: f64) -> u64 {
    assert!(!sorted.is_empty(), "nearest_rank on empty sample set");
    let n = sorted.len();
    let rank = ((p / 100.0) * n as f64).ceil() as usize;
    sorted[rank.clamp(1, n) - 1]
}

fn ns_to_us(ns: u64) -> J {
    J::F(ns as f64 / 1_000.0, 3)
}

fn median(values: &[f64]) -> f64 {
    let mut v = values.to_vec();
    v.sort_by(|a, b| a.total_cmp(b));
    let mid = v.len() / 2;
    if v.len() % 2 == 1 {
        v[mid]
    } else {
        (v[mid - 1] + v[mid]) / 2.0
    }
}

fn round_to(x: f64, decimals: i32) -> f64 {
    let f = 10f64.powi(decimals);
    (x * f).round() / f
}

fn stat_block(values: &[f64], decimals: usize) -> J {
    let min = values.iter().cloned().fold(f64::INFINITY, f64::min);
    let max = values.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    o(vec![
        ("median", J::F(median(values), decimals)),
        ("min", J::F(min, decimals)),
        ("max", J::F(max, decimals)),
        ("n", J::U(values.len() as u64)),
    ])
}

// ---------------------------------------------------------------------------------------------
// Workload framework.
// ---------------------------------------------------------------------------------------------

struct Lcg(u64);

impl Lcg {
    fn new(seed: u64) -> Self {
        Self(seed)
    }
    fn next_u64(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        self.0
    }
    fn range_i64(&mut self, low: i64, high_inclusive: i64) -> i64 {
        let span = (high_inclusive - low + 1) as u64;
        low + (self.next_u64() % span) as i64
    }
}

struct Check {
    name: String,
    passed: bool,
    detail: String,
}

fn check(name: &str, passed: bool, detail: impl Into<String>) -> Check {
    Check {
        name: name.to_string(),
        passed,
        detail: detail.into(),
    }
}

struct Spec {
    id: &'static str,
    title: &'static str,
    operation: &'static str,
    sql_template: &'static str,
    sql_example: String,
    key_distribution: &'static str,
    expected_plan: Option<&'static str>,
    storage_backend: &'static str,
    dataset: &'static str,
    rows: u64,
    row_shape: &'static str,
    key_value_sizes: &'static str,
    indexes: &'static str,
    durability: &'static str,
    sync_policy: &'static str,
    transaction_boundaries: &'static str,
    cache_state: &'static str,
    ops_per_repetition: usize,
    warmup_ops: usize,
    warmup_definition: String,
    measurement_definition: String,
    per_op_verification: &'static str,
}

/// Per-operation result: latency of the timed region, then the verification outcome.
struct OpOutcome {
    elapsed_ns: u64,
    result: Result<(), String>,
}

#[derive(Default)]
struct RepOutcome {
    attempted: u64,
    successful: u64,
    failed: u64,
    wall_ns: u64,
    samples_ns: Vec<u64>,
    failure_examples: Vec<String>,
    warmup_attempted: u64,
    warmup_failed: u64,
    logical_bytes_written_total: Option<u64>,
    logical_bytes_read_per_op: Option<u64>,
    checks: Vec<Check>,
}

impl RepOutcome {
    fn record(&mut self, op_index: usize, outcome: OpOutcome) {
        self.attempted += 1;
        match outcome.result {
            Ok(()) => {
                self.successful += 1;
                self.samples_ns.push(outcome.elapsed_ns);
            }
            Err(e) => {
                self.failed += 1;
                if self.failure_examples.len() < MAX_FAILURE_EXAMPLES {
                    self.failure_examples.push(format!("op {op_index}: {e}"));
                }
            }
        }
    }

    fn record_warmup(&mut self, outcome: OpOutcome) {
        self.warmup_attempted += 1;
        if let Err(e) = outcome.result {
            self.warmup_failed += 1;
            if self.failure_examples.len() < MAX_FAILURE_EXAMPLES {
                self.failure_examples.push(format!("warmup: {e}"));
            }
        }
    }
}

trait Workload {
    fn spec(&self) -> &Spec;
    /// Checks executed once before any measurement (plan shape, seeded data).
    fn setup_checks(&mut self) -> Vec<Check>;
    /// Runs the per-repetition warmup followed by one measured repetition.
    fn run_repetition(&mut self, rep: usize) -> RepOutcome;
}

#[derive(Clone, Copy)]
struct Scale {
    smoke: bool,
}

impl Scale {
    fn ops(&self, production: usize) -> usize {
        if self.smoke {
            (production / 100).clamp(3, 20)
        } else {
            production
        }
    }
    fn warmup(&self, production: usize) -> usize {
        if self.smoke {
            production.clamp(1, 2)
        } else {
            production
        }
    }
}

fn item_label(i: i64) -> String {
    format!("item_{i:04}_payload_fixed_32b")
}

fn seeded_memory_engine(rows: i64) -> Result<Engine<MemoryStore>, String> {
    let mut engine = Engine::open(MemoryStore::new_empty()).map_err(|e| e.to_string())?;
    engine
        .execute("CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT NOT NULL, score INTEGER NOT NULL, active BOOLEAN NOT NULL);")
        .map_err(|e| e.to_string())?;
    for i in 1..=rows {
        let active = if i % 2 == 0 { "TRUE" } else { "FALSE" };
        let sql = format!(
            "INSERT INTO items VALUES ({i}, '{}', {}, {active});",
            item_label(i),
            i * 7
        );
        engine.execute(&sql).map_err(|e| e.to_string())?;
    }
    Ok(engine)
}

fn explain_first_operator<S: StorageBackend>(engine: &mut Engine<S>, sql: &str) -> String {
    match engine.execute(&format!("EXPLAIN {sql}")) {
        Ok(QueryResult::Select { rows, .. }) if !rows.is_empty() && rows[0].len() > 1 => {
            rows[0][1].display_text()
        }
        Ok(_) => "<unexpected EXPLAIN result shape>".into(),
        Err(e) => format!("<EXPLAIN error: {e}>"),
    }
}

/// Verifies every row of `items` in a database matches the deterministic seed.
fn verify_items_table<S: StorageBackend>(engine: &mut Engine<S>, rows: i64) -> Result<(), String> {
    match engine.execute("SELECT id, label, score, active FROM items;") {
        Ok(QueryResult::Select { rows: got, .. }) => {
            if got.len() != rows as usize {
                return Err(format!("expected {rows} rows, found {}", got.len()));
            }
            let mut seen = vec![false; rows as usize + 1];
            for r in &got {
                let Value::Integer(id) = r[0] else {
                    return Err(format!("non-integer id {:?}", r[0]));
                };
                if id < 1 || id > rows || seen[id as usize] {
                    return Err(format!("unexpected or duplicate id {id}"));
                }
                seen[id as usize] = true;
                let expected = [
                    Value::Integer(id),
                    Value::Text(item_label(id)),
                    Value::Integer(id * 7),
                    Value::Boolean(id % 2 == 0),
                ];
                if r.as_slice() != expected.as_slice() {
                    return Err(format!("row {id} mismatch: {r:?}"));
                }
            }
            Ok(())
        }
        Ok(_) => Err("SELECT returned a non-row result".into()),
        Err(e) => Err(format!("SELECT failed: {e}")),
    }
}

// --- B02-indexed / B02-seqscan: point lookups on a 1,000-row in-memory table -------------------

struct PointLookup {
    spec: Spec,
    engine: Engine<MemoryStore>,
    keys: Vec<i64>,
    queries: Vec<String>,
    expect_rows_scanned: usize,
    build_error: Option<String>,
}

impl PointLookup {
    fn new(indexed: bool, scale: Scale) -> Self {
        let ops = scale.ops(10_000);
        let warmup = scale.warmup(1_000);
        let mut rng = Lcg::new(SEED);
        let keys: Vec<i64> = (0..ops.max(warmup))
            .map(|_| rng.range_i64(1, DATASET_ROWS))
            .collect();
        let queries: Vec<String> = keys
            .iter()
            .map(|k| {
                if indexed {
                    format!("SELECT id, label, score FROM items WHERE id = {k};")
                } else {
                    format!(
                        "SELECT id, label, score FROM items WHERE score = {};",
                        k * 7
                    )
                }
            })
            .collect();
        let (engine, build_error) = match seeded_memory_engine(DATASET_ROWS) {
            Ok(e) => (e, None),
            Err(err) => (
                Engine::open(MemoryStore::new_empty()).expect("open empty memory store"),
                Some(err),
            ),
        };
        let common_shape = "items(id INTEGER PRIMARY KEY, label TEXT NOT NULL, score INTEGER NOT NULL, active BOOLEAN NOT NULL); row i = (i, 'item_{i:04}_payload_fixed_32b', 7*i, i % 2 = 0)";
        let spec = if indexed {
            Spec {
                id: "B02-indexed",
                title: "Embedded primary-key point lookup",
                operation: "Single-statement SELECT of one row by primary key through Engine::execute (SQL parse + plan + PrimaryKeyIndexScan)",
                sql_template: "SELECT id, label, score FROM items WHERE id = {k};",
                sql_example: queries[0].clone(),
                key_distribution: "k uniform in [1, 1000] from a 64-bit LCG seeded with dataset_seed; the same key sequence is replayed in every repetition",
                expected_plan: Some("PrimaryKeyIndexScan"),
                storage_backend: "MemoryStore",
                dataset: "1,000-row items table built in memory before measurement",
                rows: DATASET_ROWS as u64,
                row_shape: common_shape,
                key_value_sizes: "key: 8-byte INTEGER; label: 29-byte ASCII TEXT; score: 8-byte INTEGER; active: BOOLEAN",
                indexes: "in-memory primary-key hash index on items.id (rebuilt on open); no secondary indexes",
                durability: "none: read-only workload on an in-memory MemoryStore",
                sync_policy: "not applicable: no writes",
                transaction_boundaries: "one autocommit statement per operation",
                cache_state: "warm: table resident in process memory; per-repetition warmup runs immediately before measurement",
                ops_per_repetition: ops,
                warmup_ops: warmup,
                warmup_definition: format!(
                    "{warmup} lookups (first {warmup} keys of the sequence), executed immediately before each measured repetition, verified but not recorded"
                ),
                measurement_definition: format!(
                    "{ops} sequential lookups per repetition; per-op latency covers Engine::execute only; wall time covers the whole loop including per-op result verification"
                ),
                per_op_verification: "exactly one row returned, equal to (k, item label, 7k); rows_scanned == 1",
            }
        } else {
            Spec {
                id: "B02-seqscan",
                title: "Embedded non-indexed equality lookup (full scan)",
                operation: "Single-statement SELECT filtered on a non-indexed column through Engine::execute (SeqScan + Filter over 1,000 rows)",
                sql_template: "SELECT id, label, score FROM items WHERE score = {7k};",
                sql_example: queries[0].clone(),
                key_distribution: "k uniform in [1, 1000] from a 64-bit LCG seeded with dataset_seed; the same key sequence is replayed in every repetition",
                expected_plan: Some("SeqScan"),
                storage_backend: "MemoryStore",
                dataset: "1,000-row items table built in memory before measurement",
                rows: DATASET_ROWS as u64,
                row_shape: common_shape,
                key_value_sizes: "key: 8-byte INTEGER; label: 29-byte ASCII TEXT; score: 8-byte INTEGER; active: BOOLEAN",
                indexes: "primary-key hash index on items.id exists but is not usable for score; no index on score",
                durability: "none: read-only workload on an in-memory MemoryStore",
                sync_policy: "not applicable: no writes",
                transaction_boundaries: "one autocommit statement per operation",
                cache_state: "warm: table resident in process memory; per-repetition warmup runs immediately before measurement",
                ops_per_repetition: ops,
                warmup_ops: warmup,
                warmup_definition: format!(
                    "{warmup} lookups (first {warmup} keys of the sequence), executed immediately before each measured repetition, verified but not recorded"
                ),
                measurement_definition: format!(
                    "{ops} sequential lookups per repetition; per-op latency covers Engine::execute only; wall time covers the whole loop including per-op result verification"
                ),
                per_op_verification: "exactly one row returned, equal to (k, item label, 7k); rows_scanned == 1000",
            }
        };
        Self {
            spec,
            engine,
            keys,
            queries,
            expect_rows_scanned: if indexed { 1 } else { DATASET_ROWS as usize },
            build_error,
        }
    }

    fn op(&mut self, i: usize) -> OpOutcome {
        let k = self.keys[i];
        let t0 = Instant::now();
        let res = self.engine.execute(&self.queries[i]);
        let elapsed_ns = t0.elapsed().as_nanos() as u64;
        let result = match res {
            Ok(QueryResult::Select {
                rows, rows_scanned, ..
            }) => {
                let expected = [
                    Value::Integer(k),
                    Value::Text(item_label(k)),
                    Value::Integer(k * 7),
                ];
                if rows.len() != 1 {
                    Err(format!("key {k}: expected 1 row, got {}", rows.len()))
                } else if rows[0].as_slice() != expected.as_slice() {
                    Err(format!("key {k}: wrong row {:?}", rows[0]))
                } else if rows_scanned != self.expect_rows_scanned {
                    Err(format!(
                        "key {k}: rows_scanned {rows_scanned} != {}",
                        self.expect_rows_scanned
                    ))
                } else {
                    Ok(())
                }
            }
            Ok(_) => Err(format!("key {k}: non-row result")),
            Err(e) => Err(format!("key {k}: error: {e}")),
        };
        OpOutcome { elapsed_ns, result }
    }
}

impl Workload for PointLookup {
    fn spec(&self) -> &Spec {
        &self.spec
    }

    fn setup_checks(&mut self) -> Vec<Check> {
        if let Some(e) = &self.build_error {
            return vec![check("seed_dataset", false, e.clone())];
        }
        let seeded = verify_items_table(&mut self.engine, DATASET_ROWS);
        let sample = if self.expect_rows_scanned == 1 {
            "SELECT id, label, score FROM items WHERE id = 500;"
        } else {
            "SELECT id, label, score FROM items WHERE score = 3500;"
        };
        let plan = explain_first_operator(&mut self.engine, sample);
        let expected = self.spec.expected_plan.unwrap_or_default();
        vec![
            check(
                "seed_dataset",
                seeded.is_ok(),
                match &seeded {
                    Ok(()) => format!("all {DATASET_ROWS} seeded rows verified value-by-value"),
                    Err(e) => e.clone(),
                },
            ),
            check(
                "explain_plan",
                plan == expected,
                format!("EXPLAIN {sample} -> first operator {plan}; expected {expected}"),
            ),
        ]
    }

    fn run_repetition(&mut self, _rep: usize) -> RepOutcome {
        let mut out = RepOutcome::default();
        for i in 0..self.spec.warmup_ops {
            let r = self.op(i);
            out.record_warmup(r);
        }
        let n = self.spec.ops_per_repetition;
        out.samples_ns.reserve(n);
        let t_all = Instant::now();
        for i in 0..n {
            let r = self.op(i);
            out.record(i, r);
        }
        out.wall_ns = t_all.elapsed().as_nanos() as u64;
        out
    }
}

// --- B09-ordered: compound WHERE + ORDER BY DESC LIMIT 20 -------------------------------------

struct OrderedScan {
    spec: Spec,
    engine: Engine<MemoryStore>,
    build_error: Option<String>,
}

const B09_SQL: &str = "SELECT id, label, score FROM items WHERE active = TRUE AND score >= 3500 ORDER BY score DESC LIMIT 20;";

impl OrderedScan {
    fn new(scale: Scale) -> Self {
        let ops = scale.ops(2_000);
        let warmup = scale.warmup(200);
        let (engine, build_error) = match seeded_memory_engine(DATASET_ROWS) {
            Ok(e) => (e, None),
            Err(err) => (
                Engine::open(MemoryStore::new_empty()).expect("open empty memory store"),
                Some(err),
            ),
        };
        Self {
            spec: Spec {
                id: "B09-ordered",
                title: "Filtered scan with compound WHERE, ORDER BY DESC, LIMIT 20",
                operation: "Single-statement SELECT: SeqScan + Filter (active AND score >= 3500) + Sort (score DESC) + Limit 20 through Engine::execute",
                sql_template: B09_SQL,
                sql_example: B09_SQL.to_string(),
                key_distribution: "fixed query text (no parameters)",
                expected_plan: Some("SeqScan"),
                storage_backend: "MemoryStore",
                dataset: "1,000-row items table built in memory before measurement",
                rows: DATASET_ROWS as u64,
                row_shape: "items(id INTEGER PRIMARY KEY, label TEXT NOT NULL, score INTEGER NOT NULL, active BOOLEAN NOT NULL); row i = (i, 'item_{i:04}_payload_fixed_32b', 7*i, i % 2 = 0)",
                key_value_sizes: "key: 8-byte INTEGER; label: 29-byte ASCII TEXT; score: 8-byte INTEGER; active: BOOLEAN",
                indexes: "primary-key hash index on items.id (not usable for this predicate); no secondary indexes",
                durability: "none: read-only workload on an in-memory MemoryStore",
                sync_policy: "not applicable: no writes",
                transaction_boundaries: "one autocommit statement per operation",
                cache_state: "warm: table resident in process memory; per-repetition warmup runs immediately before measurement",
                ops_per_repetition: ops,
                warmup_ops: warmup,
                warmup_definition: format!(
                    "{warmup} executions of the query immediately before each measured repetition, verified but not recorded"
                ),
                measurement_definition: format!(
                    "{ops} sequential executions per repetition; per-op latency covers Engine::execute only; wall time covers the whole loop including per-op result verification"
                ),
                per_op_verification: "exactly 20 rows; row j has score 7000 - 14j and id = score / 7 (descending even ids from 1000)",
            },
            engine,
            build_error,
        }
    }

    fn op(&mut self) -> OpOutcome {
        let t0 = Instant::now();
        let res = self.engine.execute(B09_SQL);
        let elapsed_ns = t0.elapsed().as_nanos() as u64;
        let result = match res {
            Ok(QueryResult::Select { rows, .. }) => {
                if rows.len() != 20 {
                    Err(format!("expected 20 rows, got {}", rows.len()))
                } else {
                    rows.iter()
                        .enumerate()
                        .find_map(|(j, r)| {
                            let score = 7_000 - 14 * j as i64;
                            let expected = [
                                Value::Integer(score / 7),
                                Value::Text(item_label(score / 7)),
                                Value::Integer(score),
                            ];
                            (r.as_slice() != expected.as_slice())
                                .then(|| format!("row {j} mismatch: {r:?}"))
                        })
                        .map_or(Ok(()), Err)
                }
            }
            Ok(_) => Err("non-row result".into()),
            Err(e) => Err(format!("error: {e}")),
        };
        OpOutcome { elapsed_ns, result }
    }
}

impl Workload for OrderedScan {
    fn spec(&self) -> &Spec {
        &self.spec
    }

    fn setup_checks(&mut self) -> Vec<Check> {
        if let Some(e) = &self.build_error {
            return vec![check("seed_dataset", false, e.clone())];
        }
        let seeded = verify_items_table(&mut self.engine, DATASET_ROWS);
        let plan = explain_first_operator(&mut self.engine, B09_SQL);
        vec![
            check(
                "seed_dataset",
                seeded.is_ok(),
                match &seeded {
                    Ok(()) => format!("all {DATASET_ROWS} seeded rows verified value-by-value"),
                    Err(e) => e.clone(),
                },
            ),
            check(
                "explain_plan",
                plan == "SeqScan",
                format!("EXPLAIN -> first operator {plan}; expected SeqScan"),
            ),
        ]
    }

    fn run_repetition(&mut self, _rep: usize) -> RepOutcome {
        let mut out = RepOutcome::default();
        for _ in 0..self.spec.warmup_ops {
            let r = self.op();
            out.record_warmup(r);
        }
        let n = self.spec.ops_per_repetition;
        out.samples_ns.reserve(n);
        let t_all = Instant::now();
        for i in 0..n {
            let r = self.op();
            out.record(i, r);
        }
        out.wall_ns = t_all.elapsed().as_nanos() as u64;
        out
    }
}

// --- B04-insert-memory / B04-insert-disk: single-row PK inserts --------------------------------

const INSERT_DDL: &str =
    "CREATE TABLE bench_ins (id INTEGER PRIMARY KEY, body TEXT NOT NULL, score INTEGER NOT NULL);";

fn insert_body(i: i64) -> String {
    format!("row_{i:04}_payload_32_bytes_pad")
}

fn insert_sql(i: i64) -> String {
    format!(
        "INSERT INTO bench_ins VALUES ({i}, '{}', {});",
        insert_body(i),
        i * 3
    )
}

fn timed_insert<S: StorageBackend>(engine: &mut Engine<S>, sql: &str) -> OpOutcome {
    let t0 = Instant::now();
    let res = engine.execute(sql);
    let elapsed_ns = t0.elapsed().as_nanos() as u64;
    let result = match res {
        Ok(QueryResult::Command {
            affected_rows: 1, ..
        }) => Ok(()),
        Ok(QueryResult::Command { affected_rows, .. }) => {
            Err(format!("affected_rows {affected_rows} != 1"))
        }
        Ok(_) => Err("INSERT returned rows".into()),
        Err(e) => Err(format!("error: {e}")),
    };
    OpOutcome { elapsed_ns, result }
}

fn verify_inserted<S: StorageBackend>(engine: &mut Engine<S>, n: usize) -> Result<(), String> {
    match engine.execute("SELECT id, body, score FROM bench_ins;") {
        Ok(QueryResult::Select { rows, .. }) => {
            if rows.len() != n {
                return Err(format!("expected {n} rows, found {}", rows.len()));
            }
            let mut seen = vec![false; n + 1];
            for r in &rows {
                let Value::Integer(id) = r[0] else {
                    return Err(format!("non-integer id {:?}", r[0]));
                };
                if id < 1 || id as usize > n || seen[id as usize] {
                    return Err(format!("unexpected or duplicate id {id}"));
                }
                seen[id as usize] = true;
                let expected = [
                    Value::Integer(id),
                    Value::Text(insert_body(id)),
                    Value::Integer(id * 3),
                ];
                if r.as_slice() != expected.as_slice() {
                    return Err(format!("row {id} mismatch: {r:?}"));
                }
            }
            Ok(())
        }
        Ok(_) => Err("SELECT returned a non-row result".into()),
        Err(e) => Err(format!("SELECT failed: {e}")),
    }
}

struct InsertMemory {
    spec: Spec,
    queries: Vec<String>,
}

impl InsertMemory {
    fn new(scale: Scale) -> Self {
        let ops = scale.ops(500);
        let warmup = scale.warmup(50);
        let queries: Vec<String> = (1..=ops.max(warmup) as i64).map(insert_sql).collect();
        Self {
            spec: Spec {
                id: "B04-insert-memory",
                title: "Single-row primary-key INSERT, ephemeral MemoryStore",
                operation: "Single-statement INSERT of one row through Engine::execute into an empty table on a fresh MemoryStore (candidate snapshot + PK uniqueness check + in-memory commit)",
                sql_template: "INSERT INTO bench_ins VALUES ({i}, 'row_{i:04}_payload_32_bytes_pad', {3i});",
                sql_example: queries[0].clone(),
                key_distribution: "sequential ids 1..=N in every repetition",
                expected_plan: None,
                storage_backend: "MemoryStore",
                dataset: "empty bench_ins table created (untimed) in a fresh engine at the start of each repetition",
                rows: ops as u64,
                row_shape: "bench_ins(id INTEGER PRIMARY KEY, body TEXT NOT NULL, score INTEGER NOT NULL); row i = (i, 'row_{i:04}_payload_32_bytes_pad', 3*i)",
                key_value_sizes: "key: 8-byte INTEGER; body: 30-byte ASCII TEXT; score: 8-byte INTEGER",
                indexes: "in-memory primary-key hash index on bench_ins.id",
                durability: "none: memory-only, data is lost when the process exits",
                sync_policy: "no file I/O and no fsync",
                transaction_boundaries: "one autocommit statement per operation",
                cache_state: "fresh engine per repetition; allocator and code paths warmed by the per-repetition warmup",
                ops_per_repetition: ops,
                warmup_ops: warmup,
                warmup_definition: format!(
                    "{warmup} inserts into a separate throwaway MemoryStore engine immediately before each measured repetition, verified but not recorded"
                ),
                measurement_definition: format!(
                    "{ops} sequential inserts per repetition into a fresh engine; per-op latency covers Engine::execute only; wall time covers the whole insert loop"
                ),
                per_op_verification: "Command result with affected_rows == 1; after the repetition every row is read back and compared value-by-value",
            },
            queries,
        }
    }
}

impl Workload for InsertMemory {
    fn spec(&self) -> &Spec {
        &self.spec
    }

    fn setup_checks(&mut self) -> Vec<Check> {
        Vec::new()
    }

    fn run_repetition(&mut self, _rep: usize) -> RepOutcome {
        let mut out = RepOutcome::default();
        match Engine::open(MemoryStore::new_empty()) {
            Ok(mut warm) => match warm.execute(INSERT_DDL) {
                Ok(_) => {
                    for q in self.queries.iter().take(self.spec.warmup_ops) {
                        let r = timed_insert(&mut warm, q);
                        out.record_warmup(r);
                    }
                }
                Err(e) => out.checks.push(check("warmup_setup", false, e.to_string())),
            },
            Err(e) => out.checks.push(check("warmup_setup", false, e.to_string())),
        }

        let mut eng = match Engine::open(MemoryStore::new_empty()) {
            Ok(e) => e,
            Err(e) => {
                out.checks
                    .push(check("repetition_setup", false, e.to_string()));
                return out;
            }
        };
        if let Err(e) = eng.execute(INSERT_DDL) {
            out.checks
                .push(check("repetition_setup", false, e.to_string()));
            return out;
        }
        let n = self.spec.ops_per_repetition;
        out.samples_ns.reserve(n);
        let t_all = Instant::now();
        for (i, q) in self.queries.iter().take(n).enumerate() {
            let r = timed_insert(&mut eng, q);
            out.record(i, r);
        }
        out.wall_ns = t_all.elapsed().as_nanos() as u64;
        let verified = verify_inserted(&mut eng, n);
        out.checks.push(check(
            "read_back_rows",
            verified.is_ok(),
            match verified {
                Ok(()) => format!("all {n} inserted rows read back and matched"),
                Err(e) => e,
            },
        ));
        out
    }
}

struct InsertDisk {
    spec: Spec,
    queries: Vec<String>,
    dir: TempDir,
}

impl InsertDisk {
    fn new(scale: Scale) -> Self {
        let ops = scale.ops(100);
        let warmup = scale.warmup(5);
        let queries: Vec<String> = (1..=ops.max(warmup) as i64).map(insert_sql).collect();
        Self {
            spec: Spec {
                id: "B04-insert-disk",
                title: "Single-row primary-key INSERT, durable NativeFileStore (whole-snapshot rewrite per commit)",
                operation: "Single-statement INSERT of one row through Engine::execute on a NativeFileStore; each commit encodes the full snapshot, writes it to a new temp file, sync_all, renames over the .rdb file and syncs the parent directory",
                sql_template: "INSERT INTO bench_ins VALUES ({i}, 'row_{i:04}_payload_32_bytes_pad', {3i});",
                sql_example: queries[0].clone(),
                key_distribution: "sequential ids 1..=N in every repetition",
                expected_plan: None,
                storage_backend: "NativeFileStore",
                dataset: "new .rdb file with an empty bench_ins table created (untimed) at the start of each repetition; the table grows from 0 to N rows during the repetition",
                rows: ops as u64,
                row_shape: "bench_ins(id INTEGER PRIMARY KEY, body TEXT NOT NULL, score INTEGER NOT NULL); row i = (i, 'row_{i:04}_payload_32_bytes_pad', 3*i)",
                key_value_sizes: "key: 8-byte INTEGER; body: 30-byte ASCII TEXT; score: 8-byte INTEGER",
                indexes: "in-memory primary-key hash index on bench_ins.id",
                durability: "durable on return: every INSERT returns only after its snapshot is synced and atomically renamed into place",
                sync_policy: "per commit: write temp file, File::sync_all (F_FULLFSYNC on macOS per Rust std), rename over target, fsync parent directory",
                transaction_boundaries: "one autocommit statement per operation; each statement is its own durable commit",
                cache_state: "new file per repetition in a temp directory; OS page cache not purged",
                ops_per_repetition: ops,
                warmup_ops: warmup,
                warmup_definition: format!(
                    "{warmup} durable inserts into a separate throwaway .rdb file immediately before each measured repetition, verified but not recorded"
                ),
                measurement_definition: format!(
                    "{ops} sequential durable inserts per repetition into a new file; per-op latency covers Engine::execute only (including its sync and rename); wall time covers the loop including a file-size stat after each insert"
                ),
                per_op_verification: "Command result with affected_rows == 1; after the repetition the engine is dropped, the file is reopened with NativeFileStore::open, and every row is compared value-by-value",
            },
            queries,
            dir: tempdir().expect("create temp dir for B04-insert-disk"),
        }
    }
}

impl Workload for InsertDisk {
    fn spec(&self) -> &Spec {
        &self.spec
    }

    fn setup_checks(&mut self) -> Vec<Check> {
        Vec::new()
    }

    fn run_repetition(&mut self, rep: usize) -> RepOutcome {
        let mut out = RepOutcome::default();
        let warm_path = self.dir.path().join(format!("warm_r{rep}.rdb"));
        match NativeFileStore::create(&warm_path).and_then(Engine::open) {
            Ok(mut warm) => match warm.execute(INSERT_DDL) {
                Ok(_) => {
                    for q in self.queries.iter().take(self.spec.warmup_ops) {
                        let r = timed_insert(&mut warm, q);
                        out.record_warmup(r);
                    }
                }
                Err(e) => out.checks.push(check("warmup_setup", false, e.to_string())),
            },
            Err(e) => out.checks.push(check("warmup_setup", false, e.to_string())),
        }

        let db_path = self.dir.path().join(format!("disk_r{rep}.rdb"));
        let mut eng = match NativeFileStore::create(&db_path).and_then(Engine::open) {
            Ok(e) => e,
            Err(e) => {
                out.checks
                    .push(check("repetition_setup", false, e.to_string()));
                return out;
            }
        };
        if let Err(e) = eng.execute(INSERT_DDL) {
            out.checks
                .push(check("repetition_setup", false, e.to_string()));
            return out;
        }
        let n = self.spec.ops_per_repetition;
        out.samples_ns.reserve(n);
        let mut bytes_total: u64 = 0;
        let mut size_errors = 0u64;
        let t_all = Instant::now();
        for (i, q) in self.queries.iter().take(n).enumerate() {
            let r = timed_insert(&mut eng, q);
            let ok = r.result.is_ok();
            out.record(i, r);
            if ok {
                match eng.store().file_size() {
                    Ok(b) => bytes_total += b,
                    Err(_) => size_errors += 1,
                }
            }
        }
        out.wall_ns = t_all.elapsed().as_nanos() as u64;
        out.logical_bytes_written_total = (size_errors == 0).then_some(bytes_total);
        out.checks.push(check(
            "snapshot_size_stat",
            size_errors == 0,
            format!("file-size stat failures after commits: {size_errors}"),
        ));
        drop(eng);
        let reopened = NativeFileStore::open(&db_path)
            .and_then(Engine::open)
            .map_err(|e| format!("reopen failed: {e}"))
            .and_then(|mut e| verify_inserted(&mut e, n));
        out.checks.push(check(
            "reopen_persisted_rows",
            reopened.is_ok(),
            match reopened {
                Ok(()) => format!("reopened file; all {n} rows present and matched"),
                Err(e) => e,
            },
        ));
        out
    }
}

// --- B14-reopen: open + decode + rebuild PK index ---------------------------------------------

struct Reopen {
    spec: Spec,
    _dir: TempDir,
    path: PathBuf,
    snapshot_bytes: Option<u64>,
    build_error: Option<String>,
}

impl Reopen {
    fn new(scale: Scale) -> Self {
        let ops = scale.ops(200);
        let warmup = scale.warmup(10);
        let dir = tempdir().expect("create temp dir for B14-reopen");
        let path = dir.path().join("items_1000.rdb");
        let built = seeded_memory_engine(DATASET_ROWS).and_then(|mem| {
            let mut store = NativeFileStore::create(&path).map_err(|e| e.to_string())?;
            store.save(mem.database()).map_err(|e| e.to_string())?;
            store.file_size().map_err(|e| e.to_string())
        });
        let (snapshot_bytes, build_error) = match built {
            Ok(b) => (Some(b), None),
            Err(e) => (None, Some(e)),
        };
        Self {
            spec: Spec {
                id: "B14-reopen",
                title: "Database reopen: read, decode and validate a 1,000-row snapshot and rebuild the PK index",
                operation: "NativeFileStore::open (lock, bounded read, decode validation) followed by Engine::open (load database, rebuild primary-key index)",
                sql_template: "(no SQL: Rust API calls NativeFileStore::open(path) then Engine::open(store))",
                sql_example: "Engine::open(NativeFileStore::open(\"items_1000.rdb\")?)".to_string(),
                key_distribution: "not applicable",
                expected_plan: None,
                storage_backend: "NativeFileStore",
                dataset: "1,000-row items .rdb file written once (untimed) before measurement",
                rows: DATASET_ROWS as u64,
                row_shape: "items(id INTEGER PRIMARY KEY, label TEXT NOT NULL, score INTEGER NOT NULL, active BOOLEAN NOT NULL); row i = (i, 'item_{i:04}_payload_fixed_32b', 7*i, i % 2 = 0)",
                key_value_sizes: "key: 8-byte INTEGER; label: 29-byte ASCII TEXT; score: 8-byte INTEGER; active: BOOLEAN",
                indexes: "primary-key hash index on items.id rebuilt during every open",
                durability: "none: read-only; the file is not modified",
                sync_policy: "not applicable: no writes",
                transaction_boundaries: "not applicable",
                cache_state: "warm OS page cache: the same file is read repeatedly; cold-cache reopen is not measured",
                ops_per_repetition: ops,
                warmup_ops: warmup,
                warmup_definition: format!(
                    "{warmup} reopens immediately before each measured repetition, verified but not recorded"
                ),
                measurement_definition: format!(
                    "{ops} sequential reopens per repetition; per-op latency covers NativeFileStore::open + Engine::open; engine drop and row-count verification are outside the per-op timer but inside wall time"
                ),
                per_op_verification: "reopened database contains exactly 1,000 rows in items; after each repetition one reopened engine is checked value-by-value",
            },
            _dir: dir,
            path,
            snapshot_bytes,
            build_error,
        }
    }

    fn op(&self) -> OpOutcome {
        let t0 = Instant::now();
        let res = NativeFileStore::open(&self.path).and_then(Engine::open);
        let elapsed_ns = t0.elapsed().as_nanos() as u64;
        let result = match res {
            Ok(eng) => match eng.database().get_table("items").map(|t| t.rows.len()) {
                Some(n) if n == DATASET_ROWS as usize => Ok(()),
                other => Err(format!("items row count {other:?} != {DATASET_ROWS}")),
            },
            Err(e) => Err(format!("open failed: {e}")),
        };
        OpOutcome { elapsed_ns, result }
    }
}

impl Workload for Reopen {
    fn spec(&self) -> &Spec {
        &self.spec
    }

    fn setup_checks(&mut self) -> Vec<Check> {
        if let Some(e) = &self.build_error {
            return vec![check("seed_file", false, e.clone())];
        }
        let verified = NativeFileStore::open(&self.path)
            .and_then(Engine::open)
            .map_err(|e| format!("reopen failed: {e}"))
            .and_then(|mut e| verify_items_table(&mut e, DATASET_ROWS));
        vec![check(
            "seed_file",
            verified.is_ok(),
            match verified {
                Ok(()) => format!(
                    "{} byte .rdb file reopened; all {DATASET_ROWS} rows verified",
                    self.snapshot_bytes.unwrap_or_default()
                ),
                Err(e) => e,
            },
        )]
    }

    fn run_repetition(&mut self, _rep: usize) -> RepOutcome {
        let mut out = RepOutcome::default();
        for _ in 0..self.spec.warmup_ops {
            let r = self.op();
            out.record_warmup(r);
        }
        let n = self.spec.ops_per_repetition;
        out.samples_ns.reserve(n);
        let t_all = Instant::now();
        for i in 0..n {
            let r = self.op();
            out.record(i, r);
        }
        out.wall_ns = t_all.elapsed().as_nanos() as u64;
        out.logical_bytes_read_per_op = self.snapshot_bytes;
        let verified = NativeFileStore::open(&self.path)
            .and_then(Engine::open)
            .map_err(|e| format!("reopen failed: {e}"))
            .and_then(|mut e| verify_items_table(&mut e, DATASET_ROWS));
        out.checks.push(check(
            "post_repetition_values",
            verified.is_ok(),
            match verified {
                Ok(()) => "one reopened engine verified value-by-value".to_string(),
                Err(e) => e,
            },
        ));
        out
    }
}

// ---------------------------------------------------------------------------------------------
// Result assembly.
// ---------------------------------------------------------------------------------------------

struct RepRecord {
    rep: usize,
    sequence_position: usize,
    outcome: RepOutcome,
}

fn throughput(successful: u64, wall_ns: u64) -> f64 {
    if wall_ns == 0 {
        0.0
    } else {
        successful as f64 / (wall_ns as f64 / 1e9)
    }
}

fn wall_seconds(wall_ns: u64) -> f64 {
    wall_ns as f64 / 1e9
}

fn resources_json(spec: &Spec, out: &RepOutcome) -> J {
    let mut p = Vec::new();
    push_opt(
        &mut p,
        "cpu_time_seconds",
        Err(
            "not measured: the zero-dependency harness does not sample per-process CPU time".into(),
        ),
    );
    push_opt(
        &mut p,
        "peak_rss_bytes",
        Err("not measured: the zero-dependency harness does not sample process memory".into()),
    );
    push_opt(
        &mut p,
        "device_bytes_written",
        Err("not measured: device/filesystem I/O counters are not sampled".into()),
    );
    let written = match (spec.storage_backend, out.logical_bytes_written_total) {
        ("NativeFileStore", Some(total)) if spec.sync_policy.starts_with("per commit") => {
            Ok((total, out.successful))
        }
        ("NativeFileStore", None) if spec.sync_policy.starts_with("per commit") => {
            Err("snapshot size could not be read after every commit".to_string())
        }
        _ => Err(format!(
            "not applicable: {} workload performs no file writes",
            spec.storage_backend
        )),
    };
    match written {
        Ok((total, ops)) => {
            p.push(("logical_snapshot_bytes_written_total".into(), J::U(total)));
            push_opt(
                &mut p,
                "logical_snapshot_bytes_written_per_op",
                if ops > 0 {
                    Ok(J::F(total as f64 / ops as f64, 3))
                } else {
                    Err("no successful operations".into())
                },
            );
            p.push((
                "logical_snapshot_bytes_written_method".into(),
                s("sum over successful commits of the .rdb file size measured right after the commit; every commit rewrites the whole snapshot. Excludes temp-file metadata, directory sync and filesystem/device write amplification"),
            ));
        }
        Err(reason) => {
            push_opt(
                &mut p,
                "logical_snapshot_bytes_written_total",
                Err(reason.clone()),
            );
            push_opt(&mut p, "logical_snapshot_bytes_written_per_op", Err(reason));
        }
    }
    match out.logical_bytes_read_per_op {
        Some(b) => {
            p.push(("logical_bytes_read_per_op".into(), J::U(b)));
            p.push((
                "logical_bytes_read_method".into(),
                s("size of the .rdb file read by each open; with a warm page cache this is not device I/O"),
            ));
        }
        None => push_opt(
            &mut p,
            "logical_bytes_read_per_op",
            Err(format!(
                "not applicable or not measured for this {} workload",
                spec.storage_backend
            )),
        ),
    }
    J::O(p)
}

fn write_samples(run_dir: &Path, rel: &str, samples: &[u64]) -> String {
    let mut text = String::with_capacity(samples.len() * 8);
    for ns in samples {
        text.push_str(&ns.to_string());
        text.push('\n');
    }
    let path = run_dir.join(rel);
    fs::create_dir_all(path.parent().expect("sample path parent")).expect("create samples dir");
    fs::write(&path, text.as_bytes()).expect("write samples file");
    sha256_hex(text.as_bytes())
}

struct WorkloadResult {
    json: J,
    id: &'static str,
    included: bool,
    summary_line: String,
}

fn assemble_workload(
    w: &dyn Workload,
    setup: Vec<Check>,
    reps: Vec<RepRecord>,
    run_dir: &Path,
    min_reps: usize,
) -> WorkloadResult {
    let spec = w.spec();
    let mut checks: Vec<J> = Vec::new();
    let mut all_passed = true;
    let mut push_check = |scope: String, c: &Check, all: &mut bool| {
        *all &= c.passed;
        checks.push(o(vec![
            ("scope", s(scope)),
            ("name", s(&c.name)),
            ("passed", J::Bool(c.passed)),
            ("detail", s(&c.detail)),
        ]));
    };
    for c in &setup {
        push_check("setup".into(), c, &mut all_passed);
    }
    let mut rep_json = Vec::new();
    let mut tput = Vec::new();
    let (mut p50s, mut p95s, mut p99s) = (Vec::new(), Vec::new(), Vec::new());
    let mut pooled: Vec<u64> = Vec::new();
    for r in &reps {
        let out = &r.outcome;
        let ops_ok = out.failed == 0
            && out.warmup_failed == 0
            && out.attempted == spec.ops_per_repetition as u64
            && out.successful == out.attempted;
        push_check(
            format!("repetition {}", r.rep),
            &check(
                "all_operations_verified",
                ops_ok,
                format!(
                    "{}/{} measured ops verified ({}), {} failed; warmup {}/{} ok{}",
                    out.successful,
                    out.attempted,
                    spec.per_op_verification,
                    out.failed,
                    out.warmup_attempted - out.warmup_failed,
                    out.warmup_attempted,
                    if out.failure_examples.is_empty() {
                        String::new()
                    } else {
                        format!("; examples: {}", out.failure_examples.join(" | "))
                    }
                ),
            ),
            &mut all_passed,
        );
        for c in &out.checks {
            push_check(format!("repetition {}", r.rep), c, &mut all_passed);
        }

        let rel = format!("samples/{}/rep-{}.txt", spec.id, r.rep);
        let digest = write_samples(run_dir, &rel, &out.samples_ns);
        let mut sorted = out.samples_ns.clone();
        sorted.sort_unstable();
        pooled.extend_from_slice(&sorted);

        let mut rp: Vec<(String, J)> = vec![
            ("repetition_index".into(), J::U(r.rep as u64)),
            ("sequence_position".into(), J::U(r.sequence_position as u64)),
            ("warmup_ops".into(), J::U(out.warmup_attempted)),
            ("warmup_failed_ops".into(), J::U(out.warmup_failed)),
            ("attempted_ops".into(), J::U(out.attempted)),
            ("successful_ops".into(), J::U(out.successful)),
            ("failed_ops".into(), J::U(out.failed)),
            ("timeout_ops".into(), J::U(0)),
            ("wall_ns".into(), J::U(out.wall_ns)),
            ("wall_seconds".into(), J::F(wall_seconds(out.wall_ns), 9)),
        ];
        let tp = round_to(throughput(out.successful, out.wall_ns), 3);
        push_opt(
            &mut rp,
            "throughput_ops_per_second",
            if out.successful > 0 && out.wall_ns > 0 {
                Ok(J::F(tp, 3))
            } else {
                Err("no successful operations or zero wall time".into())
            },
        );
        if sorted.is_empty() {
            push_opt(
                &mut rp,
                "latency_us",
                Err("no successful operations, so no latency samples".into()),
            );
        } else {
            let (p50, p95, p99) = (
                nearest_rank(&sorted, 50.0),
                nearest_rank(&sorted, 95.0),
                nearest_rank(&sorted, 99.0),
            );
            p50s.push(p50 as f64 / 1_000.0);
            p95s.push(p95 as f64 / 1_000.0);
            p99s.push(p99 as f64 / 1_000.0);
            tput.push(tp);
            rp.push((
                "latency_us".into(),
                o(vec![
                    ("min", ns_to_us(sorted[0])),
                    ("p50", ns_to_us(p50)),
                    ("p95", ns_to_us(p95)),
                    ("p99", ns_to_us(p99)),
                    ("max", ns_to_us(*sorted.last().expect("non-empty"))),
                ]),
            ));
        }
        rp.push(("sample_count".into(), J::U(out.samples_ns.len() as u64)));
        rp.push((
            "raw_samples".into(),
            o(vec![
                ("path", s(&rel)),
                ("format", s("text/plain; one unsigned integer per line, execution order, successful operations only")),
                ("unit", s("nanoseconds")),
                ("count", J::U(out.samples_ns.len() as u64)),
                ("sha256", s(digest)),
            ]),
        ));
        rp.push(("resources".into(), resources_json(spec, out)));
        rp.push((
            "failure_examples".into(),
            strs(out.failure_examples.iter().cloned()),
        ));
        rep_json.push(J::O(rp));
    }

    let enough_reps = reps.len() >= min_reps;
    let included = all_passed && enough_reps;
    let exclusion_reason = if !all_passed {
        Some("correctness check failed; throughput and latency are not valid".to_string())
    } else if !enough_reps {
        Some(format!(
            "only {} repetitions; at least {min_reps} required",
            reps.len()
        ))
    } else {
        None
    };

    let mut wp: Vec<(String, J)> = vec![
        ("workload_id".into(), s(spec.id)),
        ("title".into(), s(spec.title)),
        (
            "status".into(),
            s(if included { "included" } else { "excluded" }),
        ),
    ];
    if let Some(reason) = &exclusion_reason {
        wp.push(("exclusion_reason".into(), s(reason)));
    }
    let mut def = vec![
        ("operation".to_string(), s(spec.operation)),
        ("sql_template".to_string(), s(spec.sql_template)),
        ("sql_example".to_string(), s(&spec.sql_example)),
        ("key_distribution".to_string(), s(spec.key_distribution)),
    ];
    push_opt(
        &mut def,
        "expected_plan_first_operator",
        spec.expected_plan
            .map(s)
            .ok_or_else(|| "not applicable: no query plan is asserted for this workload".into()),
    );
    wp.push(("workload_definition".into(), J::O(def)));
    wp.push((
        "dataset".into(),
        o(vec![
            ("dataset_seed", J::U(SEED)),
            ("description", s(spec.dataset)),
            ("rows", J::U(spec.rows)),
            ("row_shape", s(spec.row_shape)),
            ("key_value_sizes", s(spec.key_value_sizes)),
            ("indexes", s(spec.indexes)),
        ]),
    ));
    wp.push(("storage_backend".into(), s(spec.storage_backend)));
    wp.push(("execution_mode".into(), s("embedded")));
    wp.push(("transport".into(), s("in-process")));
    wp.push(("connection_count".into(), J::U(1)));
    wp.push(("concurrency".into(), J::U(1)));
    wp.push(("batch_size".into(), J::U(1)));
    wp.push(("durability".into(), s(spec.durability)));
    wp.push(("sync_policy".into(), s(spec.sync_policy)));
    wp.push((
        "transaction_boundaries".into(),
        s(spec.transaction_boundaries),
    ));
    push_opt(
        &mut wp,
        "isolation",
        Err("not applicable: single connection issuing one autocommit statement at a time; no concurrent transactions are exercised".into()),
    );
    wp.push(("cache_state".into(), s(spec.cache_state)));
    wp.push((
        "warmup".into(),
        o(vec![
            ("definition", s(&spec.warmup_definition)),
            ("ops_per_repetition", J::U(spec.warmup_ops as u64)),
        ]),
    ));
    wp.push((
        "measurement".into(),
        o(vec![
            ("definition", s(&spec.measurement_definition)),
            ("ops_per_repetition", J::U(spec.ops_per_repetition as u64)),
            ("per_op_verification", s(spec.per_op_verification)),
        ]),
    ));
    wp.push((
        "units".into(),
        o(vec![
            ("latency", s("microseconds")),
            ("raw_samples", s("nanoseconds")),
            ("throughput", s("operations_per_second")),
            ("wall_time", s("seconds")),
            ("bytes", s("bytes")),
        ]),
    ));
    wp.push((
        "correctness".into(),
        o(vec![
            ("passed", J::Bool(all_passed)),
            ("checks", J::A(checks)),
        ]),
    ));
    wp.push(("repetitions".into(), J::A(rep_json)));

    let summary_line = if included {
        pooled.sort_unstable();
        wp.push((
            "aggregate".into(),
            o(vec![
                ("method", s("median and min/max across measured repetitions of each per-repetition value (median of an even count = mean of the two middle values); per-repetition percentiles are never averaged")),
                ("repetitions", J::U(reps.len() as u64)),
                ("throughput_ops_per_second", stat_block(&tput, 3)),
                ("latency_p50_us", stat_block(&p50s, 3)),
                ("latency_p95_us", stat_block(&p95s, 3)),
                ("latency_p99_us", stat_block(&p99s, 3)),
                (
                    "pooled_latency_us",
                    o(vec![
                        ("method", s("nearest-rank percentiles over the union of all successful samples from all measured repetitions")),
                        ("sample_count", J::U(pooled.len() as u64)),
                        ("p50", ns_to_us(nearest_rank(&pooled, 50.0))),
                        ("p95", ns_to_us(nearest_rank(&pooled, 95.0))),
                        ("p99", ns_to_us(nearest_rank(&pooled, 99.0))),
                    ]),
                ),
            ]),
        ));
        let tmin = tput.iter().cloned().fold(f64::INFINITY, f64::min);
        let tmax = tput.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        format!(
            "  {:<18} | median {:>12.1} ops/s [{:.1}..{:.1}] | median p50 {:>9.3} us | median p99 {:>10.3} us",
            spec.id,
            median(&tput),
            tmin,
            tmax,
            median(&p50s),
            median(&p99s)
        )
    } else {
        push_opt(
            &mut wp,
            "aggregate",
            Err(exclusion_reason
                .clone()
                .unwrap_or_else(|| "workload excluded".into())),
        );
        format!(
            "  {:<18} | EXCLUDED: {}",
            spec.id,
            exclusion_reason.unwrap_or_default()
        )
    };

    WorkloadResult {
        json: J::O(wp),
        id: spec.id,
        included,
        summary_line,
    }
}

fn git_provenance() -> Vec<(String, J)> {
    let mut p = Vec::new();
    let head = cmd("git", &["rev-parse", "HEAD"]);
    push_opt(&mut p, "source_commit", head.clone().map(s));
    let porcelain = cmd("git", &["status", "--porcelain", "--untracked-files=all"]);
    match &porcelain {
        Ok(text) => {
            let paths: Vec<String> = text
                .lines()
                .filter(|l| l.len() > 3)
                .map(|l| l[3..].to_string())
                .collect();
            let engine_prefixes = [
                "crates/engine/",
                "Cargo.toml",
                "Cargo.lock",
                "rust-toolchain",
            ];
            let engine_dirty: Vec<&String> = paths
                .iter()
                .filter(|p| {
                    engine_prefixes.iter().any(|pre| p.starts_with(pre))
                        && p.as_str() != HARNESS_PATH
                })
                .collect();
            p.push(("source_dirty".into(), J::Bool(!paths.is_empty())));
            p.push(("source_dirty_path_count".into(), J::U(paths.len() as u64)));
            p.push((
                "source_dirty_paths".into(),
                strs(paths.iter().take(100).cloned()),
            ));
            p.push((
                "engine_build_inputs_dirty".into(),
                J::Bool(!engine_dirty.is_empty()),
            ));
            p.push((
                "engine_build_inputs_dirty_paths".into(),
                strs(engine_dirty.iter().map(|s| s.to_string())),
            ));
            p.push((
                "engine_build_inputs_checked".into(),
                strs(
                    [
                        "crates/engine/** (excluding the harness itself)",
                        "Cargo.toml",
                        "Cargo.lock",
                        "rust-toolchain*",
                    ]
                    .iter()
                    .copied(),
                ),
            ));
        }
        Err(e) => {
            for key in [
                "source_dirty",
                "source_dirty_paths",
                "engine_build_inputs_dirty",
            ] {
                push_opt(&mut p, key, Err(e.clone()));
            }
        }
    }
    p.push(("harness_path".into(), s(HARNESS_PATH)));
    push_opt(
        &mut p,
        "harness_commit",
        cmd("git", &["log", "-1", "--format=%H", "--", HARNESS_PATH])
            .and_then(|h| {
                if h.is_empty() {
                    Err("harness file has no commit history".into())
                } else {
                    Ok(h)
                }
            })
            .map(s),
    );
    push_opt(
        &mut p,
        "harness_dirty",
        cmd("git", &["status", "--porcelain", "--", HARNESS_PATH])
            .map(|t| J::Bool(!t.trim().is_empty())),
    );
    push_opt(
        &mut p,
        "harness_sha256",
        file_sha256(Path::new(HARNESS_PATH)).map(s),
    );
    p
}

fn main() {
    sha256_self_test();
    let smoke = env::var("BENCH_SMOKE").map(|v| v == "1").unwrap_or(false);
    let scale = Scale { smoke };
    let out_root = env::args().nth(1).map(PathBuf::from).unwrap_or_else(|| {
        PathBuf::from(if smoke {
            "benchmarks/results/smoke"
        } else {
            "benchmarks/results/runs"
        })
    });
    if out_root.ends_with("latest") {
        eprintln!(
            "refusing to write into {}: benchmarks/results/latest holds the legacy-format run and is not overwritten",
            out_root.display()
        );
        std::process::exit(64);
    }

    let (measured_at, compact_ts) = utc_now();
    let started = Instant::now();
    let mut provenance = git_provenance();
    let short = cmd("git", &["rev-parse", "--short=12", "HEAD"]).unwrap_or_else(|_| "nogit".into());
    let run_id = format!("{compact_ts}-{short}{}", if smoke { "-smoke" } else { "" });
    let run_dir = out_root.join(&run_id);
    if run_dir.exists() {
        eprintln!("run directory {} already exists", run_dir.display());
        std::process::exit(73);
    }
    fs::create_dir_all(&run_dir).expect("create run directory");

    // Executable + toolchain provenance.
    let exe = env::current_exe().expect("current_exe");
    let exe_rel = env::current_dir()
        .ok()
        .and_then(|cwd| exe.strip_prefix(&cwd).ok().map(|p| p.display().to_string()))
        .unwrap_or_else(|| exe.display().to_string());
    p_push(&mut provenance, "engine_name", s("rustdb-engine"));
    p_push(
        &mut provenance,
        "engine_version",
        s(env!("CARGO_PKG_VERSION")),
    );
    p_push(&mut provenance, "executable_path", s(&exe_rel));
    match file_sha256(&exe) {
        Ok(d) => p_push(
            &mut provenance,
            "executable_digest",
            o(vec![("algorithm", s("sha256")), ("value", s(d))]),
        ),
        Err(e) => push_opt(&mut provenance, "executable_digest", Err(e)),
    }
    let debug = cfg!(debug_assertions);
    p_push(
        &mut provenance,
        "build_profile",
        s(if debug { "debug" } else { "release" }),
    );
    p_push(&mut provenance, "debug_assertions", J::Bool(debug));
    let manifest = fs::read_to_string("Cargo.toml").unwrap_or_default();
    p_push(
        &mut provenance,
        "workspace_profile_overrides_present",
        J::Bool(manifest.contains("[profile")),
    );
    let mut tc = Vec::new();
    match cmd("rustc", &["-vV"]) {
        Ok(text) => {
            let field = |name: &str| {
                text.lines()
                    .find_map(|l| l.strip_prefix(&format!("{name}: ")))
                    .map(|v| s(v.trim()))
                    .ok_or_else(|| format!("rustc -vV has no {name} line"))
            };
            push_opt(
                &mut tc,
                "rustc",
                text.lines()
                    .next()
                    .map(s)
                    .ok_or_else(|| "empty rustc -vV".into()),
            );
            push_opt(&mut tc, "rustc_commit_hash", field("commit-hash"));
            push_opt(&mut tc, "host", field("host"));
            push_opt(&mut tc, "llvm_version", field("LLVM version"));
        }
        Err(e) => push_opt(&mut tc, "rustc", Err(e)),
    }
    push_opt(&mut tc, "cargo", cmd("cargo", &["--version"]).map(s));
    tc.push(("target_arch".into(), s(env::consts::ARCH)));
    tc.push(("target_os".into(), s(env::consts::OS)));
    tc.push((
        "collection_note".into(),
        s("rustc/cargo versions are read from PATH at run time; benchmarks/run.sh builds and runs with the same toolchain in one step"),
    ));
    p_push(&mut provenance, "toolchain", J::O(tc));

    let config_paths = [
        HARNESS_PATH,
        "benchmarks/run.sh",
        "Cargo.toml",
        "Cargo.lock",
        "crates/engine/Cargo.toml",
    ];
    let config_json: Vec<J> = config_paths
        .iter()
        .map(|path| {
            let mut cp = vec![("path".to_string(), s(*path))];
            push_opt(&mut cp, "sha256", file_sha256(Path::new(path)).map(s));
            J::O(cp)
        })
        .collect();

    // Environment snapshot (start).
    let (timer_min_ns, timer_median_ns) = timer_resolution();
    let mut env_pairs = os_info();
    env_pairs.extend(cpu_and_memory());
    push_opt(&mut env_pairs, "load_average_at_start", load_average());
    push_opt(&mut env_pairs, "power_source", power_source());
    push_opt(&mut env_pairs, "thermal_state_at_start", thermal_state());

    println!(
        "Running RustDB benchmarks (run_id={run_id}, seed={SEED}, repetitions={REPETITIONS}, smoke={smoke})..."
    );

    let mut workloads: Vec<Box<dyn Workload>> = vec![
        Box::new(PointLookup::new(true, scale)),
        Box::new(PointLookup::new(false, scale)),
        Box::new(OrderedScan::new(scale)),
        Box::new(InsertMemory::new(scale)),
        Box::new(InsertDisk::new(scale)),
        Box::new(Reopen::new(scale)),
    ];
    // Same parent directory as the workloads' tempfile::tempdir() directories.
    let probe = tempdir().expect("create storage probe dir");
    let storage = storage_info(probe.path());
    drop(probe);
    let setup: Vec<Vec<Check>> = workloads.iter_mut().map(|w| w.setup_checks()).collect();

    let n = workloads.len();
    let mut reps: Vec<Vec<RepRecord>> = (0..n).map(|_| Vec::new()).collect();
    let mut order_json = Vec::new();
    for rep in 0..REPETITIONS {
        let order: Vec<usize> = (0..n).map(|k| (k + rep) % n).collect();
        order_json.push(strs(order.iter().map(|&i| workloads[i].spec().id)));
        for (pos, &wi) in order.iter().enumerate() {
            let outcome = workloads[wi].run_repetition(rep);
            println!(
                "  rep {rep} pos {pos} {:<18} {}/{} ok in {:.3}s",
                workloads[wi].spec().id,
                outcome.successful,
                outcome.attempted,
                wall_seconds(outcome.wall_ns)
            );
            reps[wi].push(RepRecord {
                rep,
                sequence_position: pos,
                outcome,
            });
        }
    }

    let mut results = Vec::new();
    for ((w, setup), reps) in workloads.iter().zip(setup).zip(reps) {
        results.push(assemble_workload(
            w.as_ref(),
            setup,
            reps,
            &run_dir,
            REPETITIONS,
        ));
    }

    push_opt(&mut env_pairs, "load_average_at_end", load_average());
    push_opt(&mut env_pairs, "thermal_state_at_end", thermal_state());
    env_pairs.push(("storage".into(), storage));
    env_pairs.push((
        "timer".into(),
        o(vec![
            ("source", s("std::time::Instant (monotonic; mach_absolute_time / CLOCK_UPTIME_RAW on macOS, CLOCK_MONOTONIC on Linux)")),
            ("observed_min_nonzero_delta_ns", J::U(timer_min_ns)),
            ("observed_median_back_to_back_delta_ns", J::U(timer_median_ns)),
            ("method", s("20,000 back-to-back Instant::now() pairs measured at start of run")),
        ]),
    ));
    env_pairs.push((
        "environment_notes".into(),
        strs([
            "Developer workstation, not a controlled benchmark lab.",
            "Background load was not controlled; load averages at start and end are recorded above.",
            "CPU frequency scaling, core placement (performance vs efficiency cores) and thermal throttling were not controlled; the harness does not pin threads.",
            "Single process, single thread; the OS page cache was not purged.",
            "Numbers describe this machine and commit only and are not comparable with other engines or machines.",
        ]),
    ));

    let (finished_at, _) = utc_now();
    let total_wall = started.elapsed().as_secs_f64();
    let excluded: Vec<&str> = results
        .iter()
        .filter(|r| !r.included)
        .map(|r| r.id)
        .collect();

    let doc = o(vec![
        ("schema_version", s(SCHEMA_VERSION)),
        ("synthetic", J::Bool(false)),
        ("smoke", J::Bool(smoke)),
        ("run_id", s(&run_id)),
        ("measured_at", s(&measured_at)),
        ("finished_at", s(&finished_at)),
        ("run_wall_seconds", J::F(total_wall, 3)),
        ("provenance", J::O(provenance)),
        ("environment", J::O(env_pairs)),
        (
            "methodology",
            o(vec![
                ("execution_mode", s("embedded")),
                ("transport", s("in-process")),
                ("connection_count", J::U(1)),
                ("concurrency", J::U(1)),
                (
                    "load_generation",
                    o(vec![
                        ("model", s("closed-loop")),
                        ("clients", J::U(1)),
                        ("think_time_ns", J::U(0)),
                        (
                            "coordinated_omission",
                            s(
                                "closed-loop single client: the next operation starts only after the previous returns, so latency excludes queueing that an open-loop arrival schedule would expose. Percentiles describe service time, not response time under a fixed offered load",
                            ),
                        ),
                    ]),
                ),
                ("repetitions_per_workload", J::U(REPETITIONS as u64)),
                (
                    "minimum_repetitions_for_publication",
                    J::U(REPETITIONS as u64),
                ),
                (
                    "workload_order",
                    s(
                        "rotated: repetition r runs the workload list starting at offset r mod N, so every workload occupies every position once over N repetitions",
                    ),
                ),
                ("execution_order", J::A(order_json)),
                (
                    "warmup_policy",
                    s(
                        "each measured repetition is immediately preceded by its own warmup operations of the same workload; warmup results are verified but excluded from samples",
                    ),
                ),
                (
                    "timeout_policy",
                    s(
                        "no per-operation deadline; the harness never abandons an operation, so timeout_ops is always 0",
                    ),
                ),
                (
                    "failure_policy",
                    s(
                        "operations returning an error or a wrong result are counted in failed_ops, excluded from latency samples and throughput, and fail the workload correctness check",
                    ),
                ),
                (
                    "acceptance_policy",
                    s(
                        "a workload is included only if every setup, per-operation and post-repetition check passes and it has at least the minimum number of repetitions; otherwise status is excluded and aggregate is null",
                    ),
                ),
                (
                    "percentile_method",
                    s(
                        "nearest-rank on raw nanosecond samples: rank = ceil(p/100 * N), value = sorted[rank-1]; reported in microseconds with 3 decimals (exact nanoseconds)",
                    ),
                ),
                (
                    "throughput_method",
                    s("successful_ops / wall_seconds of the measured loop"),
                ),
                (
                    "aggregation_method",
                    s(
                        "median and min/max across repetitions of per-repetition values; pooled percentiles over all samples are reported separately",
                    ),
                ),
                ("latency_unit", s("microseconds")),
                ("raw_sample_unit", s("nanoseconds")),
                ("dataset_seed", J::U(SEED)),
            ]),
        ),
        ("config_paths", J::A(config_json)),
        (
            "raw_artifact_paths",
            o(vec![
                (
                    "base",
                    s("relative to the directory containing this results.json"),
                ),
                (
                    "samples_glob",
                    s("samples/<workload_id>/rep-<repetition_index>.txt"),
                ),
            ]),
        ),
        ("excluded_workloads", strs(excluded.iter().copied())),
        (
            "workloads",
            J::A(
                results
                    .iter_mut()
                    .map(|r| std::mem::replace(&mut r.json, J::Null))
                    .collect(),
            ),
        ),
    ]);

    fs::write(run_dir.join("results.json"), doc.to_pretty()).expect("write results.json");
    println!("Summary (median across {REPETITIONS} repetitions, [min..max]):");
    for r in &results {
        println!("{}", r.summary_line);
    }
    println!("Wrote {}", run_dir.join("results.json").display());
    if !excluded.is_empty() {
        eprintln!("Excluded workloads (correctness or repetition failure): {excluded:?}");
        std::process::exit(2);
    }
}

fn p_push(pairs: &mut Vec<(String, J)>, key: &str, value: J) {
    pairs.push((key.to_string(), value));
}
