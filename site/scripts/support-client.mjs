// Client-side controller for /support/ (bundled to /assets/support.js by esbuild).
// Security guarantees:
// - Reads all receiving addresses exclusively from the frozen site/data/donations.json config.
// - Never reads URL query parameters, hash fragments, or DOM text to resolve addresses.
// - Generates all QR codes and PNG downloads 100% locally with zero third-party network calls.
// - Uses zero inline styles or inline scripts (strict CSP compliant).

import {
  DONATION_CONFIG,
  getDefaultNetwork,
  getDonationInstructions,
  getNetworkById,
} from "../lib/donations.mjs";
import { generateQrMatrix, rasterizeQrRgba } from "../lib/qr.mjs";

const SVG_NS = "http://www.w3.org/2000/svg";
const HERO_MOTION_KEY = "rustdb_support_hero_paused";
const CUSTOM_AMOUNT_RE = /^\d+(?:\.\d{1,6})?$/;

function createNetworkLogoNodes(net, size = 20) {
  const wrap = document.createElement("span");
  wrap.className = "net-logo-wrap";
  wrap.setAttribute("aria-hidden", "true");

  if (net.logo_dark && net.logo_light) {
    const darkImg = document.createElement("img");
    darkImg.className = "net-logo net-logo-dark";
    darkImg.src = net.logo_dark;
    darkImg.width = size;
    darkImg.height = size;
    darkImg.alt = "";
    darkImg.decoding = "async";

    const lightImg = document.createElement("img");
    lightImg.className = "net-logo net-logo-light";
    lightImg.src = net.logo_light;
    lightImg.width = size;
    lightImg.height = size;
    lightImg.alt = "";
    lightImg.decoding = "async";

    wrap.append(darkImg, lightImg);
    return wrap;
  }

  const img = document.createElement("img");
  img.className = "net-logo";
  img.src = net.logo;
  img.width = size;
  img.height = size;
  img.alt = "";
  img.decoding = "async";
  wrap.append(img);
  return wrap;
}

function createQrSvgElement(address, displayName) {
  const { count, quietZone, modules } = generateQrMatrix(address);
  const total = count + quietZone * 2;
  const pathParts = [];
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (modules[r][c]) {
        pathParts.push(`M${c + quietZone},${r + quietZone}h1v1h-1z`);
      }
    }
  }

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "donate-qr-svg");
  svg.setAttribute("viewBox", `0 0 ${total} ${total}`);
  svg.setAttribute("width", "224");
  svg.setAttribute("height", "224");
  svg.setAttribute("role", "img");
  svg.setAttribute(
    "aria-label",
    `QR code for RustDB ${DONATION_CONFIG.currency.symbol} receiving address on ${displayName}`
  );
  svg.setAttribute("shape-rendering", "crispEdges");

  const bg = document.createElementNS(SVG_NS, "rect");
  bg.setAttribute("width", String(total));
  bg.setAttribute("height", String(total));
  bg.setAttribute("fill", "#ffffff");

  const modulesPath = document.createElementNS(SVG_NS, "path");
  modulesPath.setAttribute("d", pathParts.join(""));
  modulesPath.setAttribute("fill", "#000000");

  svg.append(bg, modulesPath);
  return svg;
}

function createQrPngDataUrl(address, scale = 14) {
  const { width, height, data } = rasterizeQrRgba(address, scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  const imgData = new ImageData(new Uint8ClampedArray(data), width, height);
  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL("image/png");
}

async function copyAddressText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.className = "sr-only";
  area.setAttribute("readonly", "");
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  if (!ok) throw new Error("Clipboard copy rejected");
}

function initHeroMotionControl() {
  const stage = document.querySelector("[data-support-stage]");
  const pauseBtn = document.querySelector("[data-support-hero-pause]");
  if (!stage || !pauseBtn) return;

  let paused = false;
  try {
    paused = localStorage.getItem(HERO_MOTION_KEY) === "1";
  } catch {
    paused = false;
  }

  function sync() {
    stage.classList.toggle("is-paused", paused);
    pauseBtn.setAttribute("aria-pressed", String(paused));
    pauseBtn.textContent = paused ? "Resume motion" : "Pause motion";
  }

  pauseBtn.addEventListener("click", () => {
    paused = !paused;
    try {
      localStorage.setItem(HERO_MOTION_KEY, paused ? "1" : "0");
    } catch {
      /* storage unavailable: pause lasts for this page view */
    }
    sync();
  });

  sync();
}

function initDonationWorkbench() {
  const workbench = document.querySelector("[data-donation-workbench]");
  if (!workbench) return;

  const networkButtons = [...workbench.querySelectorAll("[data-network-option]")];
  const amountButtons = [...workbench.querySelectorAll("[data-amount-preset]")];
  const customWrap = workbench.querySelector("[data-custom-amount-wrap]");
  const customInput = workbench.querySelector("[data-custom-amount-input]");
  const customError = workbench.querySelector("[data-custom-amount-error]");
  const amountSummary = workbench.querySelector("[data-amount-summary]");
  const amountClearBtn = workbench.querySelector("[data-amount-clear]");

  const detailNetworkLogo = workbench.querySelector("[data-detail-network-logo]");
  const detailNetworkName = workbench.querySelector("[data-detail-network-name]");
  const detailAddress = workbench.querySelector("[data-detail-address]");
  const copyBtn = workbench.querySelector("[data-copy-address]");
  const saveQrBtn = workbench.querySelector("[data-save-qr]");
  const actionStatus = workbench.querySelector("[data-action-status]");
  const qrContainer = workbench.querySelector("[data-qr-container]");
  const qrNetworkName = workbench.querySelector("[data-qr-network-name]");
  const warningTitle = workbench.querySelector("[data-detail-warning-title]");
  const warningBody = workbench.querySelector("[data-detail-warning-body]");
  const instructionsNetwork = workbench.querySelector("[data-detail-instructions-network]");
  const instructionsList = workbench.querySelector("[data-detail-instructions]");

  // Always start from the canonical frozen default network.
  // URL query parameters and hash fragments are intentionally ignored.
  let activeNetwork = getDefaultNetwork();
  let selectedPreset = null; // null | number | "custom"
  let customValue = "";
  let copyTimer = 0;

  function setActionStatus(text, state = "") {
    if (!actionStatus) return;
    actionStatus.textContent = text;
    if (state) actionStatus.dataset.state = state;
    else delete actionStatus.dataset.state;
  }

  function updateAmountSummary() {
    if (!amountSummary) return;

    if (selectedPreset === null) {
      amountSummary.textContent =
        "No suggested amount selected. Enter any USDT amount in your wallet or exchange.";
      if (amountClearBtn) amountClearBtn.hidden = true;
      return;
    }

    if (amountClearBtn) amountClearBtn.hidden = false;

    if (selectedPreset === "custom") {
      const trimmed = customValue.trim();
      if (!trimmed) {
        if (customError) customError.hidden = true;
        if (customInput) customInput.removeAttribute("aria-invalid");
        amountSummary.textContent =
          `Enter a custom USDT reference amount above, or type any amount directly in your wallet on ${activeNetwork.display_name}.`;
        return;
      }
      const parsed = Number(trimmed);
      if (!CUSTOM_AMOUNT_RE.test(trimmed) || !Number.isFinite(parsed) || parsed <= 0 || parsed > 1000000) {
        if (customError) {
          customError.textContent = "Enter a positive USDT amount (up to 6 decimal places, for example 15 or 25.5).";
          customError.hidden = false;
        }
        if (customInput) customInput.setAttribute("aria-invalid", "true");
        amountSummary.textContent = "Invalid custom amount. Enter a positive number or clear the selection.";
        return;
      }
      if (customError) customError.hidden = true;
      if (customInput) customInput.removeAttribute("aria-invalid");
      amountSummary.textContent =
        `Suggested reference: ${trimmed} USDT. Enter ${trimmed} USDT manually in your wallet or exchange on ${activeNetwork.display_name}. Selecting an amount here does not initiate or complete a payment.`;
      return;
    }

    const note =
      selectedPreset === 99
        ? " (matches the $99 Apple Developer Program membership)"
        : selectedPreset === 150
          ? " (matches the 150 USDT initial fundraising target)"
          : "";
    amountSummary.textContent =
      `Suggested reference: ${selectedPreset} USDT${note}. Enter ${selectedPreset} USDT manually in your wallet or exchange on ${activeNetwork.display_name}. Selecting an amount here does not initiate or complete a payment.`;
  }

  function renderActiveNetwork() {
    // Re-read strictly by canonical ID from frozen configuration.
    const net = getNetworkById(activeNetwork.id);
    if (!net) return;
    activeNetwork = net;

    networkButtons.forEach((btn) => {
      const isSelected = btn.dataset.networkOption === net.id;
      btn.setAttribute("aria-checked", String(isSelected));
      btn.tabIndex = isSelected ? 0 : -1;
      const stateEl = btn.querySelector(".donate-network-state");
      if (stateEl) stateEl.textContent = isSelected ? "Selected" : "";
    });

    if (detailNetworkLogo) {
      detailNetworkLogo.textContent = "";
      detailNetworkLogo.appendChild(createNetworkLogoNodes(net, 20));
    }
    if (detailNetworkName) detailNetworkName.textContent = net.display_name;
    if (detailAddress) detailAddress.textContent = net.address;

    if (qrContainer) {
      qrContainer.textContent = "";
      qrContainer.appendChild(createQrSvgElement(net.address, net.display_name));
    }
    if (qrNetworkName) qrNetworkName.textContent = net.display_name;

    if (warningTitle) warningTitle.textContent = `Network safety warning: ${net.display_name}`;
    if (warningBody) warningBody.textContent = net.warning;

    if (instructionsNetwork) instructionsNetwork.textContent = net.display_name;
    if (instructionsList) {
      instructionsList.textContent = "";
      for (const stepText of getDonationInstructions(net)) {
        const li = document.createElement("li");
        li.textContent = stepText;
        instructionsList.appendChild(li);
      }
    }

    if (copyBtn) {
      clearTimeout(copyTimer);
      copyBtn.textContent = "Copy address";
    }
    setActionStatus(`Confirmed for ${net.display_name}. Compare the full address before sending.`);
    updateAmountSummary();
  }

  function selectNetworkById(id, { focus = false } = {}) {
    const net = getNetworkById(id);
    if (!net) return;
    activeNetwork = net;
    renderActiveNetwork();
    if (focus) {
      const btn = networkButtons.find((b) => b.dataset.networkOption === net.id);
      if (btn) btn.focus();
    }
  }

  networkButtons.forEach((btn, idx) => {
    btn.addEventListener("click", () => {
      selectNetworkById(btn.dataset.networkOption, { focus: false });
    });
    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowRight") {
        e.preventDefault();
        const nextBtn = networkButtons[(idx + 1) % networkButtons.length];
        selectNetworkById(nextBtn.dataset.networkOption, { focus: true });
      } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
        e.preventDefault();
        const prevBtn = networkButtons[(idx + networkButtons.length - 1) % networkButtons.length];
        selectNetworkById(prevBtn.dataset.networkOption, { focus: true });
      } else if (e.key === "Home") {
        e.preventDefault();
        selectNetworkById(networkButtons[0].dataset.networkOption, { focus: true });
      } else if (e.key === "End") {
        e.preventDefault();
        selectNetworkById(networkButtons[networkButtons.length - 1].dataset.networkOption, { focus: true });
      }
    });
  });

  function syncAmountButtons() {
    amountButtons.forEach((btn) => {
      const raw = btn.dataset.amountPreset;
      const isSelected =
        selectedPreset !== null &&
        (raw === "custom" ? selectedPreset === "custom" : Number(raw) === selectedPreset);
      btn.setAttribute("aria-pressed", String(isSelected));
    });
    if (customWrap) {
      customWrap.hidden = selectedPreset !== "custom";
    }
    if (selectedPreset !== "custom") {
      if (customError) customError.hidden = true;
      if (customInput) customInput.removeAttribute("aria-invalid");
    }
    updateAmountSummary();
  }

  amountButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const raw = btn.dataset.amountPreset;
      if (raw === "custom") {
        selectedPreset = selectedPreset === "custom" ? null : "custom";
        syncAmountButtons();
        if (selectedPreset === "custom" && customInput) customInput.focus();
      } else {
        const value = Number(raw);
        if (!Number.isFinite(value) || value <= 0) return;
        selectedPreset = selectedPreset === value ? null : value;
        syncAmountButtons();
      }
    });
  });

  if (customInput) {
    customInput.addEventListener("input", () => {
      customValue = customInput.value;
      if (selectedPreset !== "custom") {
        selectedPreset = "custom";
        syncAmountButtons();
      } else {
        updateAmountSummary();
      }
    });
  }

  if (amountClearBtn) {
    amountClearBtn.addEventListener("click", () => {
      selectedPreset = null;
      customValue = "";
      if (customInput) customInput.value = "";
      syncAmountButtons();
    });
  }

  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const net = getNetworkById(activeNetwork.id);
      if (!net) return;
      try {
        await copyAddressText(net.address);
        copyBtn.textContent = "Copied address";
        setActionStatus(`Copied complete ${net.display_name} address to clipboard.`, "copied");
      } catch {
        copyBtn.textContent = "Copy failed";
        setActionStatus("Clipboard unavailable. Select and copy the complete address directly.", "error");
      }
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copyBtn.textContent = "Copy address";
      }, 2200);
    });
  }

  if (saveQrBtn) {
    saveQrBtn.addEventListener("click", () => {
      const net = getNetworkById(activeNetwork.id);
      if (!net) return;
      saveQrBtn.disabled = true;
      try {
        const dataUrl = createQrPngDataUrl(net.address, 14);
        const link = document.createElement("a");
        link.href = dataUrl;
        link.download = net.qr_filename;
        link.className = "sr-only";
        document.body.appendChild(link);
        link.click();
        link.remove();
        setActionStatus(`Saved ${net.qr_filename} (${net.display_name} raw address QR code).`, "saved");
      } catch {
        setActionStatus("Could not export PNG QR code in this browser.", "error");
      } finally {
        saveQrBtn.disabled = false;
      }
    });
  }

  // Initial authoritative synchronization from frozen central config.
  renderActiveNetwork();
}

initHeroMotionControl();
initDonationWorkbench();
