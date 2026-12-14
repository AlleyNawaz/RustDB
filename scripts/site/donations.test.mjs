import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import {
  DONATION_CONFIG,
  getDefaultNetwork,
  getDonationInstructions,
  getNetworkById,
  getSupportedNetworks,
  validateDonationConfig,
} from "../../site/lib/donations.mjs";
import { rasterizeQrRgba, renderQrSvg } from "../../site/lib/qr.mjs";
import { renderSupport } from "../../site/pages/support.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const EXPECTED_NETWORKS = Object.freeze([
  {
    id: "bsc-bep20",
    displayName: "BNB Smart Chain (BEP20)",
    address: "0x37F7d3140bEBE816A18E9674A0692F92db803672",
    qrFilename: "rustdb-usdt-bsc-bep20-qr.png",
  },
  {
    id: "plasma-xpl",
    displayName: "Plasma (XPL)",
    address: "0x37F7d3140bEBE816A18E9674A0692F92db803672",
    qrFilename: "rustdb-usdt-plasma-xpl-qr.png",
  },
  {
    id: "tron-trc20",
    displayName: "TRON (TRC20)",
    address: "TF593m1GPAZb9WJW7EjMegvFJeHfZqm6Lh",
    qrFilename: "rustdb-usdt-tron-trc20-qr.png",
  },
  {
    id: "solana-spl",
    displayName: "Solana (SPL)",
    address: "CY6DhQjmLe7EPwvXuT2fzHvQPzM22dWvrHyaAKCtyNNa",
    qrFilename: "rustdb-usdt-solana-spl-qr.png",
  },
  {
    id: "optimism-op",
    displayName: "Optimism (OP)",
    address: "0x37F7d3140bEBE816A18E9674A0692F92db803672",
    qrFilename: "rustdb-usdt-optimism-op-qr.png",
  },
]);

const ALLOWED_ADDRESSES = new Set(EXPECTED_NETWORKS.map((n) => n.address));

/**
 * Independently parse an SVG QR code's <path d="M{x},{y}h1v1h-1z..."> back into
 * RGBA pixels so jsQR verifies the exact SVG output rendered onto the webpage.
 */
function decodeRenderedQrSvg(svgMarkup, scale = 10) {
  const vbMatch = svgMarkup.match(/viewBox="0 0 (\d+) (\d+)"/);
  assert.ok(vbMatch, "QR SVG must declare a square viewBox");
  const total = Number(vbMatch[1]);
  assert.equal(total, Number(vbMatch[2]), "QR SVG viewBox must be square");

  const pathMatch = svgMarkup.match(/<path d="([^"]+)" fill="#000000"\/>/);
  assert.ok(pathMatch, "QR SVG must contain black module path");

  const width = total * scale;
  const data = new Uint8ClampedArray(width * width * 4);
  data.fill(255);

  const cellRe = /M(\d+),(\d+)h1v1h-1z/g;
  let m;
  let painted = 0;
  while ((m = cellRe.exec(pathMatch[1])) !== null) {
    const col = Number(m[1]);
    const row = Number(m[2]);
    painted++;
    for (let dy = 0; dy < scale; dy++) {
      const yOff = (row * scale + dy) * width;
      for (let dx = 0; dx < scale; dx++) {
        const idx = (yOff + col * scale + dx) * 4;
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 255;
      }
    }
  }
  assert.ok(painted > 100, "QR SVG must paint dark modules");
  return jsQR(data, width, width);
}

describe("central multi-network USDT donation config", () => {
  it("loads cleanly from site/data/donations.json and is deep-frozen", () => {
    const check = validateDonationConfig(DONATION_CONFIG);
    assert.equal(check.ok, true, check.errors.join("\n"));
    assert.equal(Object.isFrozen(DONATION_CONFIG), true);
    assert.equal(Object.isFrozen(DONATION_CONFIG.networks), true);
    for (const net of DONATION_CONFIG.networks) {
      assert.equal(Object.isFrozen(net), true);
    }
  });

  it("exposes exactly the five required USDT networks with exact addresses", () => {
    const networks = getSupportedNetworks();
    assert.equal(networks.length, EXPECTED_NETWORKS.length);

    for (let i = 0; i < EXPECTED_NETWORKS.length; i++) {
      const expected = EXPECTED_NETWORKS[i];
      const actual = networks[i];
      assert.equal(actual.id, expected.id);
      assert.equal(actual.display_name, expected.displayName);
      assert.equal(actual.address, expected.address);
      assert.equal(actual.qr_filename, expected.qrFilename);

      const lookedUp = getNetworkById(expected.id);
      assert.ok(lookedUp, `getNetworkById(${expected.id}) must return a network`);
      assert.equal(lookedUp.address, expected.address);
    }

    assert.equal(getDefaultNetwork().id, "bsc-bep20");
    assert.equal(DONATION_CONFIG.currency.symbol, "USDT");
    assert.equal(DONATION_CONFIG.goal.amount, 150);
    assert.deepEqual(DONATION_CONFIG.suggested_amounts, [5, 10, 25, 50, 99, 150]);
  });

  it("keeps BSC, Plasma, and Optimism distinct and rejects unsupported networks", () => {
    const bsc = getNetworkById("bsc-bep20");
    const plasma = getNetworkById("plasma-xpl");
    const optimism = getNetworkById("optimism-op");

    assert.notEqual(bsc.id, plasma.id);
    assert.notEqual(bsc.id, optimism.id);
    assert.notEqual(plasma.id, optimism.id);
    assert.notEqual(bsc.warning, plasma.warning);
    assert.notEqual(bsc.warning, optimism.warning);
    assert.notEqual(bsc.qr_filename, optimism.qr_filename);

    for (const bad of ["ethereum", "erc20", "polygon", "arbitrum", "base", "__proto__", "constructor", "", null]) {
      assert.equal(getNetworkById(bad), null, `unsupported id ${String(bad)} must return null`);
    }
  });

  it("validator rejects malformed addresses, wrong currency, and em dashes", () => {
    const clone = JSON.parse(JSON.stringify(DONATION_CONFIG));
    clone.currency.symbol = "SOL";
    clone.networks[0].address = "not-an-address";
    clone.headline = "Support RustDB \u2014 today";
    const res = validateDonationConfig(clone);
    assert.equal(res.ok, false);
    assert.match(res.errors.join("\n"), /USDT/);
    assert.match(res.errors.join("\n"), /evm format/);
    assert.match(res.errors.join("\n"), /em dashes/);
  });

  it("provides network-specific instructions and irreversible transaction warnings", () => {
    for (const net of getSupportedNetworks()) {
      assert.match(net.warning, /generally irreversible/i);
      const steps = getDonationInstructions(net);
      assert.ok(steps.length >= 4);
      assert.ok(steps.some((line) => line.includes(net.display_name)));
      assert.ok(steps.some((line) => /irreversible/i.test(line)));
    }
  });
});

describe("local QR code generation and independent jsQR decoding", () => {
  for (const expected of EXPECTED_NETWORKS) {
    it(`encodes and independently decodes ${expected.displayName} (RGBA, PNG, and SVG)`, () => {
      const net = getNetworkById(expected.id);
      assert.ok(net);

      // 1. Direct RGBA matrix decode
      const rgba = rasterizeQrRgba(net.address, 12);
      const fromRgba = jsQR(rgba.data, rgba.width, rgba.height);
      assert.ok(fromRgba, `jsQR failed to decode RGBA QR for ${net.id}`);
      assert.equal(fromRgba.data, expected.address);

      // 2. Round-trip PNG export decode (mirrors Save QR code PNG bytes)
      const png = new PNG({ width: rgba.width, height: rgba.height });
      Buffer.from(rgba.data.buffer, rgba.data.byteOffset, rgba.data.byteLength).copy(png.data);
      const encodedPng = PNG.sync.write(png);
      const decodedPng = PNG.sync.read(encodedPng);
      const fromPng = jsQR(new Uint8ClampedArray(decodedPng.data), decodedPng.width, decodedPng.height);
      assert.ok(fromPng, `jsQR failed to decode exported PNG for ${net.id}`);
      assert.equal(fromPng.data, expected.address);

      // 3. Exact HTML-rendered SVG path decode
      const svg = renderQrSvg(net.address, { ariaLabel: `QR for ${net.display_name}` });
      assert.doesNotMatch(svg, /\sstyle="/i, "QR SVG must not contain inline styles");
      const fromSvg = decodeRenderedQrSvg(svg, 10);
      assert.ok(fromSvg, `jsQR failed to decode rendered SVG for ${net.id}`);
      assert.equal(fromSvg.data, expected.address);
    });
  }
});

describe("rendered /support/ page and production build integrity", () => {
  const site = {
    engineVersion: "0.1.0",
    formatLabel: "RUSTDB01 v1",
    commit: "a".repeat(40),
    commitShort: "aaaaaaa",
    engineReleased: false,
  };

  it("renders exact title, fundraising copy, all five networks, logos, and security notices", () => {
    const html = renderSupport({ site, includeClientScript: true });
    assert.ok(html.includes("<title>Support RustDB</title>"));
    assert.ok(html.includes("Support the future of RustDB."));
    assert.ok(
      html.includes(
        "RustDB is an independent, open-source database engine built from scratch in Rust. Your contributions help make RustDB easier to install, improve its performance and support continued development."
      )
    );
    assert.ok(html.includes("150 USDT"));
    assert.ok(html.includes("$99"));
    assert.ok(html.includes("Up to $51"));
    assert.ok(html.includes("Apple Developer Program membership"));
    assert.ok(html.includes("generally irreversible"));
    assert.ok(html.includes("does not automatically select"));
    assert.ok(html.includes("associated with exchange deposits"));
    assert.ok(html.includes("/assets/logos/tether-usdt.svg"));

    for (const expected of EXPECTED_NETWORKS) {
      assert.ok(html.includes(`data-network-option="${expected.id}"`));
      assert.ok(html.includes(expected.address));
    }

    for (const amount of [5, 10, 25, 50, 99, 150]) {
      assert.ok(html.includes(`data-amount-preset="${amount}"`));
    }
    assert.ok(html.includes('data-amount-preset="custom"'));

    // Strict CSP & Anti-Slop invariants
    assert.equal(html.includes("\u2014"), false, "support page must contain no em dashes");
    assert.doesNotMatch(html, /\sstyle="/i, "support page must contain no inline styles");
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, "support page must contain no inline scripts");
    assert.doesNotMatch(html, /patreon\.com|buymeacoffee\.com|ko-fi\.com/i);
    assert.doesNotMatch(html, /connect\s+wallet|eth_requestAccounts|window\.ethereum|window\.solana/i);
  });

  it("ensures every logo asset referenced by donations.json exists on disk", () => {
    const paths = [DONATION_CONFIG.currency.logo];
    for (const net of getSupportedNetworks()) {
      paths.push(net.logo);
      if (net.logo_dark) paths.push(net.logo_dark);
      if (net.logo_light) paths.push(net.logo_light);
    }
    for (const rel of new Set(paths)) {
      const full = path.join(ROOT, "site", rel.replace(/^\//, ""));
      assert.ok(fs.existsSync(full), `Missing logo asset on disk: ${full}`);
      const svg = fs.readFileSync(full, "utf8");
      assert.doesNotMatch(svg, /<script/i, `Logo asset must not contain script tags: ${rel}`);
    }
  });

  it("contains only approved receiving addresses in dist/support/ and dist/assets/support.js", () => {
    const builtHtmlPath = path.join(ROOT, "dist/support/index.html");
    const builtJsPath = path.join(ROOT, "dist/assets/support.js");
    if (!fs.existsSync(builtHtmlPath) || !fs.existsSync(builtJsPath)) {
      return; // Verified whenever dist/ has been built
    }
    const combined = `${fs.readFileSync(builtHtmlPath, "utf8")}\n${fs.readFileSync(builtJsPath, "utf8")}`;

    // Every approved address must be present
    for (const addr of ALLOWED_ADDRESSES) {
      assert.ok(combined.includes(addr), `Built support assets missing approved address ${addr}`);
    }

    // No unapproved EVM (0x + 40 hex) or TRON (T + 33 base58) addresses may exist
    const foundEvm = combined.match(/\b0x[0-9a-fA-F]{40}\b/g) || [];
    for (const addr of foundEvm) {
      assert.ok(ALLOWED_ADDRESSES.has(addr), `Unexpected EVM address in build output: ${addr}`);
    }
    const foundTron = combined.match(/\bT[1-9A-HJ-NP-Za-km-z]{33}\b/g) || [];
    for (const addr of foundTron) {
      assert.ok(ALLOWED_ADDRESSES.has(addr), `Unexpected TRON address in build output: ${addr}`);
    }
    // Check Solana addresses inside address slots / JSON config
    const jsConfigMatch = fs.readFileSync(builtJsPath, "utf8").match(/address:"([^"]+)"/g) || [];
    assert.equal(jsConfigMatch.length, 5, "Bundled support.js must embed exactly 5 network address entries");
    for (const entry of jsConfigMatch) {
      const addr = entry.slice('address:"'.length, -1);
      assert.ok(ALLOWED_ADDRESSES.has(addr), `Unexpected receiving address in support.js: ${addr}`);
    }
  });
});
