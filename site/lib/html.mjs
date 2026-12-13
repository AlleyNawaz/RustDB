// Shared HTML helpers and components for the static site.

export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function stripHtml(html) {
  return String(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

export function slugify(text) {
  return String(text)
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Format a number with a fixed count of significant figures, grouping thousands. */
export function fmtSig(n, sig = 3) {
  const v = Number(n);
  if (!Number.isFinite(v)) throw new Error(`fmtSig: non-finite value ${n}`);
  if (v === 0) return "0";
  const digits = Math.floor(Math.log10(Math.abs(v))) + 1;
  const decimals = Math.max(0, sig - digits);
  const rounded = Number(v.toPrecision(sig));
  return rounded.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function fmtInt(n) {
  return Math.round(Number(n)).toLocaleString("en-US");
}

export function fmtBytes(n) {
  const v = Number(n);
  if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1)} MB`;
  if (v >= 1024) return `${Math.round(v / 1024)} KB`;
  return `${v} bytes`;
}

const SQL_KEYWORDS = new Set(
  (
    "select from where and or not null is insert into values update set delete create table " +
    "primary key integer text boolean order by asc desc limit offset explain true false"
  ).split(" ")
);

function highlightSql(src) {
  const re = /(--[^\n]*)|('(?:[^']|'')*')|(\b\d+\b)|([A-Za-z_][A-Za-z0-9_]*)|([\s\S])/g;
  let out = "";
  let m;
  while ((m = re.exec(src)) !== null) {
    const [tok, comment, str, num, word] = m;
    if (comment) out += `<span class="tok-c">${escapeHtml(comment)}</span>`;
    else if (str) out += `<span class="tok-s">${escapeHtml(str)}</span>`;
    else if (num) out += `<span class="tok-n">${num}</span>`;
    else if (word && SQL_KEYWORDS.has(word.toLowerCase())) out += `<span class="tok-k">${escapeHtml(word)}</span>`;
    else out += escapeHtml(tok);
  }
  return out;
}

function highlightShell(src) {
  return src
    .split("\n")
    .map((line) => {
      if (/^\s*#/.test(line)) return `<span class="tok-c">${escapeHtml(line)}</span>`;
      // Highlight double-quoted SQL arguments as strings.
      return escapeHtml(line).replace(/&quot;([^&]*?(?:&(?!quot;)[^&]*?)*)&quot;/g, '<span class="tok-s">&quot;$1&quot;</span>');
    })
    .join("\n");
}

/**
 * Render a code block.
 * @param {object} o
 * @param {string} o.code     raw code (unescaped)
 * @param {string} [o.lang]   "sql" | "bash" | "text" | "rust" | "json" | ...
 * @param {string} [o.label]  header label; defaults to the language
 * @param {boolean} [o.output] render as command output (no copy button)
 * @param {boolean} [o.copy]  show a copy button (default true unless output)
 */
export function codeBlock({ code, lang = "text", label, output = false, copy } = {}) {
  const showCopy = copy ?? !output;
  const body = lang === "sql" ? highlightSql(code) : lang === "bash" ? highlightShell(code) : escapeHtml(code);
  const head = label ?? (output ? "Output" : lang);
  return `<figure class="code${output ? " is-output" : ""}">
  <div class="code-head"><span>${escapeHtml(head)}</span>${
    showCopy ? `<button type="button" class="copy-btn" data-copy>Copy</button>` : ""
  }</div>
  <pre tabindex="0"><code${lang ? ` data-lang="${escapeHtml(lang)}"` : ""}>${body}</code></pre>
</figure>`;
}

export function statusLabel(status, text) {
  return `<span class="status" data-status="${escapeHtml(status)}">${escapeHtml(text)}</span>`;
}

export function notice({ kind = "info", title, html }) {
  return `<div class="notice is-${kind}">${title ? `<p class="notice-title">${escapeHtml(title)}</p>` : ""}${html}</div>`;
}

export function tableScroll(label, tableHtml) {
  return `<div class="table-scroll" role="region" aria-label="${escapeHtml(label)}" tabindex="0">${tableHtml}</div>`;
}
