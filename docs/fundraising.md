# RustDB Fundraising & Transparency

RustDB is an independent, open-source database engine built from scratch in Rust under the MIT license. Contributions are completely voluntary and never restrict access to RustDB source code, CLI binaries, Developer Preview installers, documentation, or the Browser Playground.

Public donation page: [https://rustdb.vercel.app/support/](https://rustdb.vercel.app/support/)

## Initial Fundraising Target

Initial target: **150 USDT**

| Planned Allocation | Target | Purpose |
|---|---|---|
| Apple Developer Program membership | `$99` | Enables Developer ID Application signing and Apple notarization credentials so RustDB can publish signed and notarized macOS installers after completing the required release checks. |
| Dedicated domain and project expenses | `Up to $51` | Covers a dedicated domain name for RustDB and minor project infrastructure or release expenses. |

## Supported Cryptocurrency & Networks

RustDB currently accepts direct **USDT (Tether)** contributions only. No Patreon, Buy Me a Coffee, or external fundraising platform is used.

All receiving addresses are stored in one central frozen configuration file: [`site/data/donations.json`](../site/data/donations.json). The network selector, local QR code generator, PNG exporter, and clipboard copy action all read from this single source.

| Network | Standard | Verified USDT Receiving Address |
|---|---|---|
| BNB Smart Chain | `BEP20` | `0x37F7d3140bEBE816A18E9674A0692F92db803672` |
| Plasma | `XPL` | `0x37F7d3140bEBE816A18E9674A0692F92db803672` |
| TRON | `TRC20` | `TF593m1GPAZb9WJW7EjMegvFJeHfZqm6Lh` |
| Solana | `SPL` | `CY6DhQjmLe7EPwvXuT2fzHvQPzM22dWvrHyaAKCtyNNa` |
| Optimism | `OP` | `0x37F7d3140bEBE816A18E9674A0692F92db803672` |

Although BNB Smart Chain, Plasma, and Optimism share the same `0x` receiving address format here, they remain separate supported networks. Do not assume that other EVM networks (such as Ethereum ERC20, Polygon, Arbitrum, or Base) are supported.

## Security Guarantees

- **Direct public transfers only:** RustDB never asks for private keys, seed phrases, wallet passwords, exchange credentials, wallet connections, smart contract approvals, or transaction signing permissions.
- **Zero third-party payment scripts:** QR codes are generated locally in the browser and at build time from the exact raw receiving addresses, with strict CSP enforcement (`default-src 'self'`).
- **No URL parameter overrides:** Query strings and hash fragments cannot modify or substitute any receiving address.
- **Raw address QR codes:** Scanning a QR code enters only the receiving address; contributors must confirm both the **USDT** asset and the matching transfer network in their wallet or exchange before sending.
- **Irreversible transfers:** Cryptocurrency transactions are generally irreversible. Always double-check cryptocurrency, network, and full address before confirming.

## Tracking & Transparency Policy

- The receiving addresses listed above are associated with exchange deposits.
- Public blockchain balances on these addresses do **not** represent donations received by RustDB.
- Personal deposits, unrelated transfers, and exchange wallet movements are never counted as fundraising contributions.
- RustDB does not display fabricated progress percentages, synthetic supporter counts, or automated transaction confirmations. Fundraising status updates are published manually only after verification.

## Automated Verification

Run the automated donation and QR verification suite with:

```bash
node --test scripts/site/donations.test.mjs
```

The test suite verifies every network's exact receiving address from `site/data/donations.json`, confirms config immutability and unsupported-network rejection, checks that only approved addresses appear in the built `dist/` bundle, and decodes every network's generated RGBA, PNG, and SVG QR code using the independent `jsqr` decoder.
