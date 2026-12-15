# Coordinated Vulnerability Disclosure Policy

RustDB welcomes responsible security research across its Rust database engine, CLI, loopback server, WebAssembly bridge, static website, and build/release tooling.

## How to Report

Please do **not** publish exploit details or open public GitHub issues before a fix has been coordinated.

1. **Preferred channel:** Submit a private report through GitHub Security Advisories if enabled at `https://github.com/AlleyNawaz/RustDB/security/advisories/new`.
2. **Fallback channel:** If private advisories are not enabled, open a minimal contact notice to `@AlleyNawaz` without sensitive exploit details so a private channel can be established.

Include as much of the following as safely possible:

- Affected component (`rustdb-engine`, `rustdb-cli`, `rustdb-server`, `rustdb-wasm`, `/playground/`, `/support/`, or CI/release workflow)
- Commit SHA or release tag
- Minimal, safe reproduction steps or proof-of-concept SQL / `.rdb` input
- Expected behavior vs. observed security impact

## Scope

### In Scope

- Memory safety bugs, panics/DoS, integer overflows, or data corruption in `rustdb-engine`, `rustdb-cli`, `rustdb-server`, or `rustdb-wasm`
- Parser, codec (`RUSTDB01`), or storage path-confinement bypasses
- Loopback server `Host`/`Origin`/CSRF bypasses or header injection in `rustdb-server`
- Cross-site scripting (XSS), CSP bypass, worker message validation bypass, or IndexedDB integrity bypass on `https://rustdb.vercel.app`
- Tampering or address-override vulnerabilities affecting `/support/` donation flows
- GitHub Actions workflow injection or supply-chain integrity issues

### Out of Scope

- Denial-of-service, fuzzing, or automated high-volume scanning against the live Vercel production deployment (`https://rustdb.vercel.app`); run stress and fuzz tests only against local builds
- Reports claiming `rustdb-server` lacks internet-facing authentication or TLS (explicitly documented as loopback-only Developer Preview)
- Reports claiming IndexedDB or `.rdb` files are unencrypted at rest (documented design boundary)
- Social engineering, phishing, or spam targeting maintainers or contributors

## Response Targets

RustDB is maintained independently on a best-effort open-source basis. Target response milestones:

- **Acknowledgment:** within 5 business days
- **Initial triage and severity assessment:** within 10 business days
- **Fix and coordinated advisory:** prioritized immediately for Critical/High findings; standard release cadence for Medium/Low findings

## Safe Harbor

Good-faith security research conducted locally on copies of this repository or via non-destructive inspection of `https://rustdb.vercel.app` without accessing, modifying, or disrupting other users' data is welcomed and will not face legal action from the maintainer.
