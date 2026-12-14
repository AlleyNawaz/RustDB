# Third-Party Notices

RustDB's SQL lexer, parser, AST, validator, query executor, and `RUSTDB01` binary storage engine are original pure-Rust code with zero external database engine dependencies.

The workspace uses the following verified direct third-party crates (resolved from `Cargo.lock`):

| Crate | Version | License | Purpose | Source |
|---|---|---|---|---|
| `axum` | `0.8.9` | `MIT` | Local loopback HTTP workbench server (`rustdb-server`) | https://github.com/tokio-rs/axum |
| `http-body-util` | `0.1.5` | `MIT` | HTTP body test helper (`rustdb-server` dev-dependency) | https://github.com/hyperium/http-body |
| `serde` | `1.0.229` | `MIT OR Apache-2.0` | Typed AST, schema, and API serialization | https://github.com/serde-rs/serde |
| `serde_json` | `1.0.157` | `MIT OR Apache-2.0` | JSON responses for loopback server and WASM bridge | https://github.com/serde-rs/json |
| `tempfile` | `3.27.0` | `MIT OR Apache-2.0` | Isolated temporary test databases (dev-dependency only) | https://github.com/Stebalien/tempfile |
| `tokio` | `1.54.1` | `MIT` | Async runtime for local `rustdb-server` | https://github.com/tokio-rs/tokio |
| `tower` | `0.5.3` | `MIT` | Router test service utilities (`rustdb-server` dev-dependency) | https://github.com/tower-rs/tower |
| `wasm-bindgen` | `0.2.130` | `MIT OR Apache-2.0` | Rust-to-JavaScript bridge for browser WebAssembly sandbox (`rustdb-wasm`) | https://github.com/wasm-bindgen/wasm-bindgen |

Total resolved Cargo packages across workspace and dev-dependencies: `71` (see `Cargo.lock` for exact transitive versions).

## Website assets

The homepage query illustration uses [Three.js](https://github.com/mrdoob/three.js) under the MIT license. Its license ships at `/assets/licenses/LICENSE-Three.js.txt`. The `/support/` page generates local QR codes using [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) under the MIT license (bundled locally into `/assets/support.js`). Automated QR verification tests use [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0) and [pngjs](https://github.com/pngjs/pngjs) (MIT) as development-only dependencies. The site uses [esbuild](https://github.com/evanw/esbuild), also under the MIT license, to bundle client scripts. See `package-lock.json` for installed versions.

Self-hosted cryptocurrency and network logos under `site/assets/logos/` use official brand vector marks sourced from [web3icons](https://github.com/0xa3k5/web3icons) (MIT license: Tether USDT, BNB Smart Chain, TRON, Solana, Optimism) and the official [Plasma Brand Kit](https://www.plasma.org/brand-kit) (Plasma dark and light logomarks).

The public website (`site/assets/fonts/`) self-hosts latin subsets of IBM Plex Sans (400, 400 italic, 500, 600) and IBM Plex Mono (400, 500), taken from the `@fontsource/ibm-plex-sans` 5.3.1 and `@fontsource/ibm-plex-mono` 5.3.2 packages. Copyright IBM Corp. Licensed under the SIL Open Font License 1.1; the licence texts ship next to the font files (`LICENSE-IBM-Plex-Sans.txt`, `LICENSE-IBM-Plex-Mono.txt`).

## Trademark Notice

"Rust" and the Rust logo are trademarks of the Rust Foundation. Tether (USDT), BNB Chain, Plasma (XPL), TRON, Solana, Optimism, and Apple/macOS marks are trademarks of their respective owners and are used solely to identify supported transfer networks or operating system targets. RustDB is an independent project and is not affiliated with or endorsed by the Rust Foundation, PostgreSQL, MySQL, SQLite, Redis, Tether, BNB Chain, Plasma, TRON, Solana, Optimism, or Apple.
