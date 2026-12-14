// RustDB Multi-Network USDT Support & Fundraising page (/support/).
// All receiving addresses, network metadata, warnings, and funding targets are
// derived strictly from site/data/donations.json via site/lib/donations.mjs.

import {
  DONATION_CONFIG,
  getDefaultNetwork,
  getDonationInstructions,
  getSupportedNetworks,
} from "../lib/donations.mjs";
import { escapeHtml } from "../lib/html.mjs";
import { brandMark, renderLayout, REPO_URL } from "../lib/layout.mjs";
import { renderQrSvg } from "../lib/qr.mjs";

function renderNetworkLogo(net, size = 24) {
  if (net.logo_dark && net.logo_light) {
    return `<span class="net-logo-wrap" aria-hidden="true">` +
      `<img class="net-logo net-logo-dark" src="${escapeHtml(net.logo_dark)}" width="${size}" height="${size}" alt="" decoding="async">` +
      `<img class="net-logo net-logo-light" src="${escapeHtml(net.logo_light)}" width="${size}" height="${size}" alt="" decoding="async">` +
      `</span>`;
  }
  return `<span class="net-logo-wrap" aria-hidden="true">` +
    `<img class="net-logo" src="${escapeHtml(net.logo)}" width="${size}" height="${size}" alt="" decoding="async">` +
    `</span>`;
}

/**
 * Architectural Data Foundry hero visual: five verified USDT settlement rails
 * converging through the RustDB Foundry core into the transparent 150 USDT
 * planned allocation ($99 Apple Developer Program + up to $51 domain/expenses).
 * Respects Pause motion and prefers-reduced-motion: reduce (R-39).
 */
function renderHeroAllocationSvg() {
  return `<svg class="support-stage-svg" viewBox="0 0 640 388" width="640" height="388" role="img" aria-label="Architectural diagram showing five supported USDT networks (BSC, Plasma, TRON, Solana, Optimism) routing into the RustDB 150 USDT initial funding goal: 99 dollars for Apple Developer Program membership and up to 51 dollars for a dedicated domain and project expenses." xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="support-rail-grad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="var(--signal)" stop-opacity="0.25"/>
      <stop offset="55%" stop-color="var(--accent)" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.35"/>
    </linearGradient>
  </defs>

  <!-- Subtle architectural base grid frame -->
  <rect x="14" y="14" width="612" height="360" rx="8" class="ss-frame"/>
  <line x1="14" y1="54" x2="626" y2="54" class="ss-rule"/>
  <line x1="14" y1="326" x2="626" y2="326" class="ss-rule"/>

  <!-- Top telemetry header -->
  <text x="32" y="39" class="ss-mono ss-subtle">PLANNED ALLOCATION LEDGER · USDT DIRECT</text>
  <text x="608" y="39" text-anchor="end" class="ss-mono ss-signal">GOAL: 150 USDT</text>

  <!-- Five network intake rails converging to center hub (264, 190) -->
  <g class="ss-rails" fill="none">
    <path d="M138 98 H194 C216 98 220 190 250 190" class="ss-rail-base"/>
    <path d="M138 144 H190 C212 144 218 190 250 190" class="ss-rail-base"/>
    <path d="M138 190 H250" class="ss-rail-base"/>
    <path d="M138 236 H190 C212 236 218 190 250 190" class="ss-rail-base"/>
    <path d="M138 282 H194 C216 282 220 190 250 190" class="ss-rail-base"/>

    <!-- Animated flow signals along intake rails -->
    <path d="M138 98 H194 C216 98 220 190 250 190" class="ss-rail-pulse ss-pulse-1"/>
    <path d="M138 144 H190 C212 144 218 190 250 190" class="ss-rail-pulse ss-pulse-2"/>
    <path d="M138 190 H250" class="ss-rail-pulse ss-pulse-3"/>
    <path d="M138 236 H190 C212 236 218 190 250 190" class="ss-rail-pulse ss-pulse-4"/>
    <path d="M138 282 H194 C216 282 220 190 250 190" class="ss-rail-pulse ss-pulse-5"/>
  </g>

  <!-- Five network intake nodes -->
  <g class="ss-nodes">
    <rect x="32" y="83" width="106" height="30" rx="5" class="ss-node"/>
    <circle cx="46" cy="98" r="3.5" class="ss-dot-signal"/>
    <text x="58" y="102" class="ss-mono ss-ink">BSC · BEP20</text>

    <rect x="32" y="129" width="106" height="30" rx="5" class="ss-node"/>
    <circle cx="46" cy="144" r="3.5" class="ss-dot-signal"/>
    <text x="58" y="148" class="ss-mono ss-ink">Plasma · XPL</text>

    <rect x="32" y="175" width="106" height="30" rx="5" class="ss-node"/>
    <circle cx="46" cy="190" r="3.5" class="ss-dot-accent"/>
    <text x="58" y="194" class="ss-mono ss-ink">TRON · TRC20</text>

    <rect x="32" y="221" width="106" height="30" rx="5" class="ss-node"/>
    <circle cx="46" cy="236" r="3.5" class="ss-dot-signal"/>
    <text x="58" y="240" class="ss-mono ss-ink">Solana · SPL</text>

    <rect x="32" y="267" width="106" height="30" rx="5" class="ss-node"/>
    <circle cx="46" cy="282" r="3.5" class="ss-dot-signal"/>
    <text x="58" y="286" class="ss-mono ss-ink">Optimism · OP</text>
  </g>

  <!-- Center RustDB Foundry hub -->
  <g transform="translate(250, 148)">
    <rect x="0" y="0" width="84" height="84" rx="10" class="ss-hub"/>
    <rect x="24" y="16" width="36" height="36" rx="7" class="ss-hub-mark-frame"/>
    <path d="M31 25h22l-2.8 4.4H31z" class="ss-hub-top"/>
    <path d="M31 31.8h15.6l-2.4 4.1H31z" class="ss-hub-copper"/>
    <rect x="48.8" y="31.8" width="4" height="4.1" rx="0.9" class="ss-hub-signal"/>
    <path d="M31 38.4h22v4.2H31z" class="ss-hub-base"/>
    <text x="42" y="69" text-anchor="middle" class="ss-mono ss-hub-label">USDT</text>
  </g>

  <!-- Output rails from center hub to planned allocations -->
  <g fill="none">
    <path d="M334 176 C362 176 364 136 390 136" class="ss-rail-base"/>
    <path d="M334 204 C362 204 364 244 390 244" class="ss-rail-base"/>
    <path d="M334 176 C362 176 364 136 390 136" class="ss-rail-pulse ss-pulse-out-1"/>
    <path d="M334 204 C362 204 364 244 390 244" class="ss-rail-pulse ss-pulse-out-2"/>
  </g>

  <!-- Allocation Card 1: $99 Apple Developer Program -->
  <g transform="translate(390, 86)">
    <rect width="218" height="96" rx="7" class="ss-alloc-card ss-alloc-primary"/>
    <text x="16" y="25" class="ss-mono ss-accent">ALLOCATION 01 · 66%</text>
    <text x="16" y="51" class="ss-alloc-amount">$99</text>
    <text x="16" y="70" class="ss-alloc-title">Apple Developer Program</text>
    <rect x="16" y="80" width="186" height="5" rx="2" class="ss-bar-track"/>
    <rect x="16" y="80" width="123" height="5" rx="2" class="ss-bar-copper"/>
  </g>

  <!-- Allocation Card 2: Up to $51 Domain & Project Expenses -->
  <g transform="translate(390, 198)">
    <rect width="218" height="96" rx="7" class="ss-alloc-card"/>
    <text x="16" y="25" class="ss-mono ss-signal">ALLOCATION 02 · 34%</text>
    <text x="16" y="51" class="ss-alloc-amount">Up to $51</text>
    <text x="16" y="70" class="ss-alloc-title">Domain &amp; project expenses</text>
    <rect x="16" y="80" width="186" height="5" rx="2" class="ss-bar-track"/>
    <rect x="16" y="80" width="63" height="5" rx="2" class="ss-bar-signal"/>
  </g>

  <!-- Bottom ledger footer -->
  <text x="32" y="355" class="ss-mono ss-subtle">TARGET: 150 USDT ($99 + UP TO $51)</text>
  <text x="608" y="355" text-anchor="end" class="ss-mono ss-muted">PROGRESS: MANUAL UPDATES ONLY</text>
</svg>`;
}

function renderNetworkOption(net, isSelected) {
  return `<button type="button" class="donate-network-btn" role="radio" id="net-opt-${escapeHtml(
    net.id
  )}" data-network-option="${escapeHtml(net.id)}" aria-checked="${isSelected ? "true" : "false"}" tabindex="${
    isSelected ? "0" : "-1"
  }">
  ${renderNetworkLogo(net, 24)}
  <span class="donate-network-meta">
    <span class="donate-network-name">${escapeHtml(net.name)}</span>
    <span class="donate-network-std mono">${escapeHtml(net.standard)}</span>
  </span>
  <span class="donate-network-state" aria-hidden="true">${isSelected ? "Selected" : ""}</span>
</button>`;
}

function renderNoscriptTable(networks) {
  return `<noscript>
  <div class="donate-noscript">
    <p class="notice-title">JavaScript is disabled: all five verified USDT receiving addresses</p>
    <p class="meta">Confirm both the network and complete address before transferring. Cryptocurrency transactions are generally irreversible.</p>
    <div class="table-scroll" role="region" aria-label="Verified USDT receiving addresses" tabindex="0">
      <table class="data is-compact">
        <thead>
          <tr>
            <th scope="col">Network</th>
            <th scope="col">Standard</th>
            <th scope="col">USDT Receiving Address</th>
          </tr>
        </thead>
        <tbody>
          ${networks
            .map(
              (net) => `<tr>
            <th scope="row">${escapeHtml(net.name)}</th>
            <td class="mono">${escapeHtml(net.standard)}</td>
            <td class="mono donate-address-cell">${escapeHtml(net.address)}</td>
          </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
  </div>
</noscript>`;
}

export function renderSupport({ site, includeClientScript = true }) {
  const cfg = DONATION_CONFIG;
  const networks = getSupportedNetworks();
  const initial = getDefaultNetwork();
  const initialInstructions = getDonationInstructions(initial);
  const initialQrSvg = renderQrSvg(initial.address, {
    ariaLabel: `QR code for RustDB ${cfg.currency.symbol} receiving address on ${initial.display_name}`,
    size: 224,
  });

  const amountButtons = cfg.suggested_amounts
    .map(
      (amt) =>
        `<button type="button" class="donate-amount-btn" data-amount-preset="${amt}" aria-pressed="false">${amt} ${escapeHtml(
          cfg.currency.symbol
        )}</button>`
    )
    .join("");

  const allocationRows = cfg.goal.allocations
    .map(
      (row) => `<tr>
      <th scope="row">${escapeHtml(row.title)}</th>
      <td class="num">${escapeHtml(row.amount_label)}</td>
      <td>${escapeHtml(row.detail)}</td>
    </tr>`
    )
    .join("");

  const content = `
<!-- SECTION 01: SUPPORT HERO & ANIMATED ALLOCATION LEDGER -->
<section class="support-hero" aria-labelledby="support-h1">
  <div class="container support-hero-grid">
    <div class="support-hero-copy">
      <p class="support-brand-line">
        ${brandMark()}
        <span class="support-brand-label">RustDB Open-Source Funding</span>
        <span class="mono support-goal-pill">Goal: ${cfg.goal.amount} ${escapeHtml(cfg.goal.currency)}</span>
      </p>
      <h1 id="support-h1" class="support-hero-title">${escapeHtml(cfg.headline)}</h1>
      <p class="hero-lead">${escapeHtml(cfg.description)}</p>
      <div class="btn-row hero-actions">
        <a class="btn btn-primary" href="#donate-console">Contribute with USDT</a>
        <a class="btn btn-secondary" href="#allocation">Inspect funding target</a>
      </div>
      <p class="hero-safety">Direct USDT transfers only across five supported networks. No Patreon, Buy Me a Coffee, or third-party fundraising platforms, and no gated RustDB features.</p>
    </div>

    <div class="support-stage-col">
      <div class="support-stage" data-support-stage>
        <span class="core-tick core-tick-tl" aria-hidden="true"></span>
        <span class="core-tick core-tick-tr" aria-hidden="true"></span>
        <span class="core-tick core-tick-bl" aria-hidden="true"></span>
        <span class="core-tick core-tick-br" aria-hidden="true"></span>
        ${renderHeroAllocationSvg()}
      </div>
      <div class="support-stage-controls">
        <p class="core-caption">
          <span class="core-caption-tag">PLANNED ALLOCATION</span>
          <span>Target breakdown only. No automated on-chain progress or synthetic supporter counts.</span>
        </p>
        <button type="button" class="core-pause" data-support-hero-pause aria-pressed="false">Pause motion</button>
      </div>
    </div>
  </div>
</section>

<!-- SECTION 02: THREE-STEP MULTI-NETWORK USDT DONATION INTERFACE -->
<section class="band band-surface" id="donate-console" aria-labelledby="heading-donate">
  <div class="container">
    <div class="section-head">
      <span class="kicker">Direct Cryptocurrency Contribution</span>
      <h2 id="heading-donate">Three steps to send USDT</h2>
      <p>Choose your network below to load its exact receiving address, locally generated QR code, and network-specific safety warning. RustDB never asks you to connect a wallet or sign a transaction.</p>
    </div>

    <div class="donate-workbench" data-donation-workbench>
      <div class="donate-controls-col">
        <!-- STEP 1: SELECT CRYPTOCURRENCY -->
        <section class="donate-step-panel" aria-labelledby="step-crypto-heading">
          <div class="donate-step-head">
            <span class="donate-step-num mono">01</span>
            <h3 id="step-crypto-heading">Select cryptocurrency</h3>
          </div>
          <div class="donate-asset-card" aria-label="Selected cryptocurrency: USDT (Tether)">
            <img class="donate-asset-logo" src="${escapeHtml(cfg.currency.logo)}" width="32" height="32" alt="Tether USDT official logo" decoding="async">
            <div class="donate-asset-info">
              <strong>${escapeHtml(cfg.currency.symbol)}</strong>
              <span>${escapeHtml(cfg.currency.name)}</span>
            </div>
            <span class="donate-selected-badge">Active asset</span>
          </div>
          <p class="meta">${escapeHtml(cfg.currency.note)}</p>
        </section>

        <!-- STEP 2: SELECT NETWORK -->
        <section class="donate-step-panel" aria-labelledby="step-network-heading">
          <div class="donate-step-head">
            <span class="donate-step-num mono">02</span>
            <h3 id="step-network-heading">Select network</h3>
          </div>
          <div class="donate-network-list" role="radiogroup" aria-labelledby="step-network-heading" data-network-group>
            ${networks.map((net, idx) => renderNetworkOption(net, idx === 0)).join("\n            ")}
          </div>
          <p class="meta">Selecting a network immediately updates Step 3 and never switches automatically. BNB Smart Chain, Plasma, and Optimism share the same <code>0x</code> address here, yet remain distinct networks; do not send on Ethereum (ERC20), Polygon, Arbitrum, or any unlisted network.</p>
        </section>

        <!-- OPTIONAL SUGGESTED AMOUNTS -->
        <section class="donate-step-panel donate-amounts-panel" aria-labelledby="step-amount-heading">
          <div class="donate-step-head">
            <span class="donate-step-num mono">OPT</span>
            <h3 id="step-amount-heading">Suggested amounts (optional)</h3>
          </div>
          <p class="meta">These options are reference suggestions only. Enter the transfer amount directly in your own wallet or exchange; selecting an amount here does not complete a payment.</p>
          <div class="donate-amount-grid" role="group" aria-labelledby="step-amount-heading">
            ${amountButtons}
            <button type="button" class="donate-amount-btn" data-amount-preset="custom" aria-pressed="false">Custom amount</button>
          </div>
          <div class="donate-custom-field" data-custom-amount-wrap hidden>
            <label for="donate-custom-amount">Custom amount (${escapeHtml(cfg.currency.symbol)})</label>
            <div class="donate-custom-input-row">
              <input id="donate-custom-amount" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="Enter amount, e.g. 15" data-custom-amount-input aria-describedby="donate-custom-hint">
              <span class="mono donate-custom-unit" aria-hidden="true">${escapeHtml(cfg.currency.symbol)}</span>
            </div>
            <p id="donate-custom-hint" class="meta">Reference value only. You will enter this amount in your wallet or exchange.</p>
            <p class="donate-field-error" data-custom-amount-error role="alert" hidden></p>
          </div>
          <div class="donate-amount-status-bar">
            <p class="meta" data-amount-summary role="status" aria-live="polite">No suggested amount selected. Enter any USDT amount in your wallet or exchange.</p>
            <button type="button" class="btn btn-ghost btn-sm" data-amount-clear hidden>Clear selection</button>
          </div>
        </section>
      </div>

      <!-- STEP 3: DONATION DETAILS -->
      <section class="donate-details-panel" aria-labelledby="step-details-heading" data-donation-details>
        <div class="donate-step-head">
          <span class="donate-step-num mono">03</span>
          <h3 id="step-details-heading">Donation details</h3>
        </div>

        <dl class="donate-summary-grid">
          <div class="donate-summary-item">
            <dt>Selected cryptocurrency</dt>
            <dd>
              <img class="donate-inline-logo" src="${escapeHtml(cfg.currency.logo)}" width="20" height="20" alt="" decoding="async">
              <span>${escapeHtml(cfg.currency.display_name)}</span>
            </dd>
          </div>
          <div class="donate-summary-item">
            <dt>Selected network</dt>
            <dd>
              <span data-detail-network-logo>${renderNetworkLogo(initial, 20)}</span>
              <span data-detail-network-name>${escapeHtml(initial.display_name)}</span>
            </dd>
          </div>
        </dl>

        <div class="donate-transfer-grid">
          <div class="donate-address-col">
            <p class="donate-field-label">Complete receiving address</p>
            <div class="donate-address-box">
              <code class="donate-address-code" data-detail-address tabindex="0">${escapeHtml(initial.address)}</code>
            </div>
            <div class="donate-action-row">
              <button type="button" class="btn btn-primary" data-copy-address>Copy address</button>
              <button type="button" class="btn btn-secondary" data-save-qr>Save QR code</button>
            </div>
            <p class="meta donate-action-status" data-action-status role="status" aria-live="polite">Confirmed for ${escapeHtml(
              initial.display_name
            )}. Compare the full address before sending.</p>
          </div>

          <div class="donate-qr-panel">
            <div class="donate-qr-frame" data-qr-container>
              ${initialQrSvg}
            </div>
            <p class="donate-qr-note">Raw address QR code generated locally. Scanning enters only the receiving address and does not automatically select <strong>${escapeHtml(
              cfg.currency.symbol
            )}</strong> or <strong data-qr-network-name>${escapeHtml(initial.display_name)}</strong>.</p>
          </div>
        </div>

        <div class="notice is-warning donate-warning" role="region" aria-label="Network safety warning">
          <p class="notice-title" data-detail-warning-title>Network safety warning: ${escapeHtml(initial.display_name)}</p>
          <p data-detail-warning-body>${escapeHtml(initial.warning)}</p>
        </div>

        <div class="donate-instructions">
          <h4>Donation instructions (<span data-detail-instructions-network>${escapeHtml(initial.display_name)}</span>)</h4>
          <ol class="donate-steps-list" data-detail-instructions>
            ${initialInstructions.map((line) => `<li>${escapeHtml(line)}</li>`).join("\n            ")}
          </ol>
        </div>

        ${renderNoscriptTable(networks)}
      </section>
    </div>
  </div>
</section>

<!-- SECTION 03: FUNDRAISING PURPOSE & APPLE NOTARIZATION ALLOCATION -->
<section class="band" id="allocation" aria-labelledby="heading-allocation">
  <div class="container">
    <div class="section-head">
      <span class="kicker">Fundraising Purpose</span>
      <h2 id="heading-allocation">Initial fundraising goal: ${cfg.goal.amount} ${escapeHtml(cfg.goal.currency)}</h2>
      <p>Every dollar of the initial target maps to a concrete release prerequisite or infrastructure expense. RustDB remains MIT-licensed, open source, and unrestricted for every user.</p>
    </div>

    <div class="support-allocation-grid">
      <div class="table-scroll" role="region" aria-label="Planned allocation of the 150 USDT target" tabindex="0">
        <table class="data">
          <thead>
            <tr>
              <th scope="col">Planned allocation</th>
              <th scope="col" class="num">Target</th>
              <th scope="col">Purpose</th>
            </tr>
          </thead>
          <tbody>
            ${allocationRows}
            <tr class="donate-total-row">
              <th scope="row">Initial fundraising target</th>
              <td class="num">${cfg.goal.amount} ${escapeHtml(cfg.goal.currency)}</td>
              <td>Covers signing credentials first, then a dedicated domain and minor project expenses.</td>
            </tr>
          </tbody>
        </table>
      </div>

      <aside class="support-macos-box" aria-labelledby="heading-macos-funding">
        <span class="kicker">macOS Distribution Prerequisite</span>
        <h3 id="heading-macos-funding">Why official macOS installers need funding</h3>
        <p>RustDB already packages and tests native Apple Silicon and Intel macOS disk images, published today as ad-hoc signed <a href="/downloads/#developer-preview">Developer Previews</a>. Because ad-hoc builds are not signed with an Apple Developer ID certificate, macOS Gatekeeper warns users on first launch.</p>
        <p>Funding the $99 annual Apple Developer Program membership will help RustDB provide signed and notarized macOS installers after completing the necessary release checks tracked on the <a href="/roadmap/#item-signed-release">Roadmap</a>.</p>
        <p class="meta">Donations are strictly optional. RustDB source builds, CLI binaries, documentation, Developer Preview DMGs, and the WebAssembly playground remain completely free and open.</p>
      </aside>
    </div>
  </div>
</section>

<!-- SECTION 04: TRANSPARENCY, TRACKING & SECURITY -->
<section class="band band-surface" id="transparency" aria-labelledby="heading-transparency">
  <div class="container">
    <div class="section-head">
      <span class="kicker">Transparency &amp; Security</span>
      <h2 id="heading-transparency">Honest tracking and direct-transfer security</h2>
      <p>Clear boundaries on how contributions are verified and what this page will never ask you to do.</p>
    </div>

    <div class="support-policy-grid">
      <div class="support-policy-block">
        <h3>Donation tracking and transparency</h3>
        <ul>
          <li><strong>Exchange deposit addresses:</strong> ${escapeHtml(cfg.tracking_policy.exchange_deposit_notice)}</li>
          <li><strong>No false attribution:</strong> ${escapeHtml(cfg.tracking_policy.attribution_notice)}</li>
          <li><strong>No fabricated metrics:</strong> This page never displays automated progress percentages, synthetic supporter counts, or unverified transaction confirmations.</li>
          <li><strong>Auditable configuration:</strong> All five receiving addresses are stored in <a href="${REPO_URL}/blob/${escapeHtml(
            site.commit
          )}/site/data/donations.json"><code>site/data/donations.json</code></a> and last confirmed on <time datetime="${escapeHtml(
            cfg.last_verified
          )}">${escapeHtml(cfg.last_verified)}</time>.</li>
        </ul>
      </div>

      <div class="support-policy-block">
        <h3>Security guarantees</h3>
        <ul>
          <li><strong>Single configuration source:</strong> The network selector, local QR code generator, and clipboard copy action all read from the same frozen configuration file.</li>
          <li><strong>No URL overrides:</strong> Query parameters and untrusted page inputs cannot modify or replace any receiving address.</li>
          <li><strong>No credentials or wallet connections:</strong> RustDB never asks for private keys, seed phrases, wallet passwords, exchange credentials, wallet connections, smart contract approvals, or transaction signing permissions.</li>
          <li><strong>Irreversible transfers:</strong> Cryptocurrency transactions are generally irreversible. Always verify that your wallet or exchange is set to <strong>USDT</strong> on your selected network before confirming.</li>
        </ul>
      </div>
    </div>
  </div>
</section>`;

  return renderLayout({
    title: cfg.page_title,
    exactTitle: true,
    description:
      "Support independent development of RustDB with direct multi-network USDT contributions across BNB Smart Chain, Plasma, TRON, Solana, and Optimism.",
    path: cfg.page_path,
    activeNav: "support",
    content,
    site,
    scripts: includeClientScript ? ["/assets/support.js"] : [],
  });
}
