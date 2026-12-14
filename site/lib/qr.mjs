// Deterministic local ISO/IEC 18004 QR code generator shared by build-time SSR
// and the browser donation controller. Encodes raw receiving addresses only;
// zero external APIs or network calls.

import qrcode from "qrcode-generator";

const DEFAULT_ERROR_CORRECTION = "M";
const QUIET_ZONE_MODULES = 4;

/**
 * Generate a boolean module matrix for a raw string payload.
 * Uses Byte mode explicitly so mixed-case EVM, TRON, and Solana addresses encode verbatim.
 */
export function generateQrMatrix(payload, errorCorrection = DEFAULT_ERROR_CORRECTION) {
  if (typeof payload !== "string" || payload.length === 0) {
    throw new Error("QR payload must be a non-empty string");
  }
  const qr = qrcode(0, errorCorrection);
  qr.addData(payload, "Byte");
  qr.make();
  const count = qr.getModuleCount();
  const modules = [];
  for (let row = 0; row < count; row++) {
    const line = new Array(count);
    for (let col = 0; col < count; col++) {
      line[col] = qr.isDark(row, col);
    }
    modules.push(line);
  }
  return { count, quietZone: QUIET_ZONE_MODULES, modules };
}

/**
 * Render a CSP-safe SVG (no inline style attributes) with a crisp white quiet zone
 * and pure black modules so mobile wallet scanners decode reliably in both themes.
 */
export function renderQrSvg(payload, { ariaLabel, size = 224 } = {}) {
  const { count, quietZone, modules } = generateQrMatrix(payload);
  const total = count + quietZone * 2;
  const pathParts = [];
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (modules[r][c]) {
        pathParts.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
      }
    }
  }
  const label = ariaLabel
    ? ariaLabel
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
    : "QR code for cryptocurrency receiving address";
  return `<svg class="donate-qr-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" role="img" aria-label="${label}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${pathParts.join("")}" fill="#000000"/></svg>`;
}

/**
 * Rasterize a QR matrix into an RGBA Uint8ClampedArray for PNG export or decoder verification.
 */
export function rasterizeQrRgba(payload, scale = 12) {
  const { count, quietZone, modules } = generateQrMatrix(payload);
  const totalModules = count + quietZone * 2;
  const dimension = totalModules * scale;
  const data = new Uint8ClampedArray(dimension * dimension * 4);
  data.fill(255); // Pure opaque white background + quiet zone

  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (!modules[r][c]) continue;
      const startY = (r + quietZone) * scale;
      const startX = (c + quietZone) * scale;
      for (let dy = 0; dy < scale; dy++) {
        const rowOffset = (startY + dy) * dimension;
        for (let dx = 0; dx < scale; dx++) {
          const idx = (rowOffset + startX + dx) * 4;
          data[idx] = 0;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
          data[idx + 3] = 255;
        }
      }
    }
  }
  return { width: dimension, height: dimension, data };
}
