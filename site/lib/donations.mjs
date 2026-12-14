// Single source of truth for RustDB multi-network USDT donation configuration.
// Consumed identically at static build time (site/pages/support.mjs),
// in the bundled browser controller (site/scripts/support-client.mjs),
// and in automated verification tests (scripts/site/donations.test.mjs).
//
// Security invariant: receiving addresses come exclusively from site/data/donations.json,
// are deep-frozen at load time, and can never be overridden by URL query parameters
// or DOM state.

import rawConfig from "../data/donations.json" with { type: "json" };

const ADDRESS_PATTERNS = Object.freeze({
  evm: /^0x[0-9a-fA-F]{40}$/,
  tron: /^T[1-9A-HJ-NP-Za-km-z]{33}$/,
  solana: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
});

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) {
      deepFreeze(v);
    }
  }
  return value;
}

export function validateDonationConfig(config) {
  const errors = [];
  if (!config || typeof config !== "object") {
    return { ok: false, errors: ["donation config must be an object"] };
  }
  if (config.schema_version !== 1) {
    errors.push(`schema_version must be 1, got ${config.schema_version}`);
  }
  if (config.currency?.symbol !== "USDT") {
    errors.push(`currency.symbol must be USDT, got ${config.currency?.symbol}`);
  }
  if (config.goal?.amount !== 150 || config.goal?.currency !== "USDT") {
    errors.push("goal must specify 150 USDT");
  }
  if (!Array.isArray(config.networks) || config.networks.length !== 5) {
    errors.push("networks must list exactly 5 supported networks");
  } else {
    const seenIds = new Set();
    for (const net of config.networks) {
      if (!net || typeof net !== "object") {
        errors.push("network entry must be an object");
        continue;
      }
      if (!net.id || seenIds.has(net.id)) {
        errors.push(`duplicate or missing network id: ${net.id}`);
      }
      seenIds.add(net.id);
      const pattern = ADDRESS_PATTERNS[net.address_family];
      if (!pattern) {
        errors.push(`network ${net.id} has unknown address_family "${net.address_family}"`);
      } else if (typeof net.address !== "string" || !pattern.test(net.address)) {
        errors.push(`network ${net.id} address "${net.address}" does not match ${net.address_family} format`);
      }
      if (!net.display_name || !net.warning || !net.qr_filename) {
        errors.push(`network ${net.id} is missing display_name, warning, or qr_filename`);
      }
    }
  }
  if (JSON.stringify(config).includes("\u2014")) {
    errors.push("donations.json must not contain decorative em dashes");
  }
  return { ok: errors.length === 0, errors };
}

const check = validateDonationConfig(rawConfig);
if (!check.ok) {
  throw new Error(`Invalid site/data/donations.json:\n  ${check.errors.join("\n  ")}`);
}

export const DONATION_CONFIG = deepFreeze(rawConfig);

const NETWORKS_BY_ID = new Map(DONATION_CONFIG.networks.map((net) => [net.id, net]));

export function getSupportedNetworks() {
  return DONATION_CONFIG.networks;
}

export function getDefaultNetwork() {
  return DONATION_CONFIG.networks[0];
}

/**
 * Look up a supported network strictly by canonical id.
 * Returns null for any unknown or untrusted identifier.
 */
export function getNetworkById(id) {
  if (typeof id !== "string") return null;
  return NETWORKS_BY_ID.get(id) || null;
}

/**
 * Build concise network-specific donation instructions from canonical config.
 */
export function getDonationInstructions(network) {
  const net = typeof network === "string" ? getNetworkById(network) : network;
  if (!net) throw new Error("Unknown donation network");
  return [
    `Open your wallet or exchange withdrawal page and select ${DONATION_CONFIG.currency.display_name}.`,
    `Select ${net.display_name} as the transfer network and verify it matches the network chosen above.`,
    `Copy the complete receiving address or scan the raw address QR code, then compare the first and last characters.`,
    `Enter your chosen USDT amount manually in your wallet or exchange and review network fees.`,
    `Confirm the transfer only after verifying cryptocurrency, network, and address. Cryptocurrency transactions are generally irreversible.`,
  ];
}
