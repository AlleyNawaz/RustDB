// Static HTML generator for the /playground/ RustDB Web Studio IDE route.
// Strict CSP safe: zero inline scripts, zero inline style attributes, zero Three.js bloat.

import { escapeHtml } from "../lib/html.mjs";
import { brandMark, ORIGIN } from "../lib/layout.mjs";

export function renderWebStudioPage({ manifest, cssUrl, appUrl, workerUrl, manifestUrl }) {
  const title = "RustDB Web Studio | Browser SQL Database";
  const description =
    "Create databases, run SQL, manage tables, inspect execution plans, and persist .rdb files locally in your browser with the pure-Rust RustDB WebAssembly engine.";

  return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${ORIGIN}/playground/">
  <meta name="color-scheme" content="dark light">
  <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
  <link rel="preload" href="/assets/fonts/ibm-plex-sans-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/assets/fonts/ibm-plex-mono-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
  <script src="/assets/theme-init.js"></script>
  <link rel="stylesheet" href="${escapeHtml(cssUrl)}">
</head>
<body data-studio-worker="${escapeHtml(workerUrl)}" data-studio-manifest="${escapeHtml(manifestUrl)}" data-studio-build="${escapeHtml(manifest.buildId)}" data-studio-commit="${escapeHtml(manifest.shortCommit || manifest.commit.slice(0, 7))}" data-studio-commit-full="${escapeHtml(manifest.commit)}" data-studio-wasm="${escapeHtml(manifest.wasmUrl)}" data-studio-glue="${escapeHtml(manifest.glueUrl)}" data-studio-wasm-bytes="${escapeHtml(String(manifest.wasmBytes))}" data-studio-wasm-sha="${escapeHtml(manifest.wasmSha256)}">
  <a class="skip-link" href="#ide-main">Skip to SQL workspace</a>

  <div class="ide-root" id="ide-root">
    <!-- Top App Bar (54px) -->
    <header class="ide-topbar" role="banner">
      <div class="topbar-left">
        <button type="button" class="ws-btn ws-btn-ghost ws-btn-icon" id="btn-toggle-sidebar" aria-expanded="true" aria-controls="ide-sidebar" aria-label="Toggle database explorer">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
        </button>
        <a class="topbar-brand" href="/" aria-label="RustDB home">
          ${brandMark()}
          <span>RustDB</span>
        </a>
        <span class="topbar-sep" aria-hidden="true"></span>
        <button type="button" class="ws-btn db-picker-btn" id="btn-db-picker" aria-haspopup="dialog" aria-controls="dlg-databases" disabled>
          <span class="db-picker-name" id="active-db-label">No database</span>
          <span aria-hidden="true">&#9662;</span>
        </button>
        <span class="state-pill" id="engine-state-pill" data-tone="busy" role="status" aria-live="polite">Starting...</span>
      </div>

      <div class="topbar-center">
        <button type="button" class="ws-btn cmd-trigger" id="btn-command-palette" aria-haspopup="dialog" aria-controls="dlg-palette">
          <span>Commands...</span>
          <kbd aria-hidden="true">Ctrl+K</kbd>
        </button>
      </div>

      <div class="topbar-right">
        <button type="button" class="ws-btn ws-btn-sm hide-mobile" id="btn-new-table" disabled>New Table</button>
        <button type="button" class="ws-btn ws-btn-sm hide-mobile" id="btn-import-export" aria-haspopup="dialog" aria-controls="dlg-io" disabled>Import / Export</button>
        <button type="button" class="ws-btn ws-btn-sm" id="btn-toggle-inspector" aria-expanded="false" aria-controls="ide-inspector">Inspector</button>
        <button type="button" class="ws-btn ws-btn-sm hide-mobile" id="btn-settings" aria-haspopup="dialog" aria-controls="dlg-settings">Settings</button>
        <button type="button" class="ws-btn ws-btn-sm" id="btn-theme-toggle" aria-pressed="true">Dark</button>
        <nav class="site-nav-links" aria-label="RustDB site links">
          <a href="/docs/">Docs</a>
          <a href="/downloads/">Downloads</a>
          <a href="/support/">Support</a>
        </nav>
      </div>
    </header>

    <!-- 3-Pane IDE Body -->
    <div class="ide-body">
      <!-- Left Explorer Sidebar -->
      <aside class="ide-sidebar" id="ide-sidebar" aria-label="Database explorer">
        <div class="sidebar-scroll">
          <section aria-labelledby="exp-tables-heading">
            <div class="panel-head">
              <h2 id="exp-tables-heading">Tables</h2>
              <div class="panel-head-actions">
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="btn-sidebar-new-table" disabled>+ Table</button>
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="btn-refresh-catalog" disabled>Refresh</button>
              </div>
            </div>
            <div id="explorer-empty" class="field-hint">Open or create a database to browse tables.</div>
            <ul class="tree-list" id="table-tree" role="tree" aria-label="Database tables"></ul>
          </section>

          <section aria-labelledby="exp-saved-heading">
            <div class="panel-head">
              <h2 id="exp-saved-heading">Saved Queries</h2>
            </div>
            <div id="saved-empty" class="field-hint">No saved queries yet.</div>
            <ul class="sidebar-list" id="saved-list"></ul>
          </section>

          <section aria-labelledby="exp-history-heading">
            <div class="panel-head">
              <h2 id="exp-history-heading">History</h2>
              <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="btn-clear-history">Clear</button>
            </div>
            <div class="history-controls">
              <label class="sr-only" for="input-history-search">Search execution history</label>
              <input class="ws-input ws-input-sm" id="input-history-search" type="search" placeholder="Filter history..." autocomplete="off">
              <div class="history-filter-row" role="group" aria-label="Filter history by status">
                <button type="button" class="ws-chip is-active" data-history-filter="all" aria-pressed="true">All</button>
                <button type="button" class="ws-chip" data-history-filter="ok" aria-pressed="false">Success</button>
                <button type="button" class="ws-chip" data-history-filter="err" aria-pressed="false">Failed</button>
              </div>
            </div>
            <div id="history-empty" class="field-hint">No queries executed yet.</div>
            <ul class="sidebar-list" id="history-list"></ul>
          </section>
        </div>
      </aside>

      <div class="resizer-v" id="sidebar-resizer" role="separator" aria-orientation="vertical" aria-label="Resize explorer sidebar" aria-valuemin="200" aria-valuemax="360" aria-valuenow="248" tabindex="0"></div>

      <!-- Center Workspace -->
      <main class="ide-main" id="ide-main" tabindex="-1">
        <!-- Context Banner (read-only lock, temporary memory warning, sync notice) -->
        <div class="ws-banner ws-banner-warn" id="workspace-banner" role="alert" hidden>
          <span id="workspace-banner-text"></span>
          <div class="ws-banner-actions" id="workspace-banner-actions"></div>
        </div>

        <!-- Boot / Onboarding / Storage Recovery / Fatal Error View -->
        <section class="onboarding-stage" id="onboarding-stage" aria-labelledby="onboarding-title">
          <div class="onboarding-card">
            <h1 id="onboarding-title">Starting RustDB WebAssembly engine...</h1>
            <p class="onboarding-lead" id="onboarding-lead">Loading the compiled pure-Rust database engine inside a dedicated Web Worker. All databases stay locally in your browser.</p>
            <div id="onboarding-body"></div>
          </div>
        </section>

        <!-- Active SQL Workbench View -->
        <div class="ide-main" id="active-workbench" hidden>
          <!-- Query Tab Bar -->
          <div class="query-tabbar" id="query-tabbar" role="tablist" aria-label="SQL query tabs"></div>

          <!-- SQL Editor Pane -->
          <section class="editor-pane" id="editor-pane" aria-label="SQL editor">
            <div class="editor-toolbar">
              <div class="toolbar-group">
                <div class="split-run-group" id="split-run-group">
                  <button type="button" class="ws-btn ws-btn-primary split-run-main" id="btn-run-sql" title="Run selected SQL or current statement (Ctrl/Cmd+Enter)">Run</button>
                  <button type="button" class="ws-btn ws-btn-primary split-run-caret" id="btn-run-mode-menu" aria-haspopup="menu" aria-expanded="false" aria-controls="run-mode-menu" aria-label="Choose SQL execution mode" title="Execution modes">
                    <span aria-hidden="true">&#9662;</span>
                  </button>
                  <div class="run-mode-menu" id="run-mode-menu" role="menu" aria-label="SQL execution modes" hidden>
                    <button type="button" class="run-mode-item" role="menuitem" data-exec-mode="current_statement">
                      <span class="run-mode-label">Run Current Statement</span>
                      <kbd class="run-mode-kbd" data-kbd-action="run">Ctrl/Cmd+Enter</kbd>
                    </button>
                    <button type="button" class="run-mode-item" role="menuitem" data-exec-mode="selection" id="menu-exec-selection">
                      <span class="run-mode-label">Run Selected SQL</span>
                      <kbd class="run-mode-kbd">Selection</kbd>
                    </button>
                    <button type="button" class="run-mode-item" role="menuitem" data-exec-mode="current_line">
                      <span class="run-mode-label">Run Current Line</span>
                      <kbd class="run-mode-kbd" data-kbd-action="runLine">Alt/Option+Enter</kbd>
                    </button>
                    <div class="run-mode-sep" role="separator"></div>
                    <button type="button" class="run-mode-item" role="menuitem" data-exec-mode="script">
                      <span class="run-mode-label">Run Entire Script</span>
                      <kbd class="run-mode-kbd" data-kbd-action="runScript">Ctrl/Cmd+Shift+Enter</kbd>
                    </button>
                    <button type="button" class="run-mode-item" role="menuitem" data-exec-mode="from_cursor">
                      <span class="run-mode-label">Run From Cursor</span>
                      <kbd class="run-mode-kbd">Cursor to end</kbd>
                    </button>
                    <button type="button" class="run-mode-item" role="menuitem" data-exec-mode="until_cursor">
                      <span class="run-mode-label">Run Until Cursor</span>
                      <kbd class="run-mode-kbd">Start to cursor</kbd>
                    </button>
                    <div class="run-mode-sep" role="separator"></div>
                    <button type="button" class="run-mode-item" role="menuitem" data-exec-mode="run_and_advance">
                      <span class="run-mode-label">Run and Advance</span>
                      <kbd class="run-mode-kbd" data-kbd-action="runAndAdvance">Ctrl/Cmd+Alt+Enter</kbd>
                    </button>
                  </div>
                </div>
                <button type="button" class="ws-btn" id="btn-run-script" title="Execute all statements in the active tab in order (Ctrl/Cmd+Shift+Enter)">Run Script</button>
                <label class="sr-only" for="select-script-policy">Script error handling</label>
                <select class="ws-select ws-select-sm hide-mobile" id="select-script-policy" title="Script execution error handling">
                  <option value="stop_on_error">Stop on error</option>
                  <option value="continue_on_error">Continue on error</option>
                  <option value="transactional">In transaction</option>
                </select>
                <button type="button" class="ws-btn ws-btn-danger" id="btn-stop-sql" hidden>Stop</button>
                <button type="button" class="ws-btn" id="btn-explain-sql" title="Inspect real RustDB execution plan for current statement">Explain</button>
                <button type="button" class="ws-btn ws-btn-ghost" id="btn-format-sql" title="Format SQL (Ctrl/Cmd+Shift+F)">Format</button>
                <button type="button" class="ws-btn ws-btn-ghost" id="btn-save-query" title="Save query locally (Ctrl/Cmd+S)">Save</button>
                <span class="shortcut-tag hide-mobile" id="toolbar-shortcut-hint">Ctrl/Cmd+Enter</span>
              </div>
              <div class="toolbar-group">
                <label class="sr-only" for="select-sample-sql">Insert verified sample SQL</label>
                <select class="ws-select ws-select-sm" id="select-sample-sql">
                  <option value="">Insert verified SQL example...</option>
                </select>
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm hide-mobile" id="btn-autocomplete" title="Show context-aware completions (Ctrl/Cmd+Space)">Complete</button>
              </div>
            </div>

            <div class="code-editor-shell">
              <div class="ed-gutter" id="editor-gutter" role="group" aria-label="Line numbers and statement run buttons"></div>
              <div class="ed-stack">
                <pre class="ed-highlight" id="editor-highlight" aria-hidden="true"></pre>
                <label class="sr-only" for="sql-editor">SQL editor</label>
                <textarea class="ed-textarea" id="sql-editor" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="Write RustDB SQL here (Ctrl/Cmd+Enter runs current statement or selection, Ctrl/Cmd+Shift+Enter runs script)..."></textarea>
                <div class="ac-popover" id="editor-autocomplete" hidden></div>
              </div>
            </div>

            <div class="sql-diag-bar" id="sql-diag-bar" role="alert" hidden>
              <div class="sql-diag-main">
                <div class="sql-diag-head">
                  <strong class="sql-diag-title" id="sql-diag-title">SQL Error</strong>
                  <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm mono" id="btn-diag-jump" hidden>Line 1, Col 1</button>
                </div>
                <p class="sql-diag-explanation" id="sql-diag-explanation"></p>
                <div class="sql-diag-suggestion-wrap" id="sql-diag-suggestion-wrap" hidden>
                  <div class="sql-diag-suggestion-label">Suggested correction (never executed automatically):</div>
                  <pre class="sql-diag-suggestion mono" id="sql-diag-suggestion"></pre>
                </div>
                <div class="sql-diag-actions">
                  <button type="button" class="ws-btn ws-btn-primary ws-btn-sm" id="btn-diag-apply-fix" hidden>Apply Fix</button>
                  <button type="button" class="ws-btn ws-btn-sm" id="btn-diag-copy-fix" hidden>Copy Example</button>
                  <button type="button" class="ws-btn ws-btn-primary ws-btn-sm" id="btn-diag-extra-action" hidden></button>
                  <a class="ws-btn ws-btn-ghost ws-btn-sm" id="link-diag-docs" href="/docs/sql/overview/" target="_blank" rel="noopener noreferrer">View Documentation</a>
                  <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="btn-dismiss-diag">Dismiss</button>
                </div>
                <details class="diag-tech-details" id="sql-diag-tech">
                  <summary>Technical Details</summary>
                  <div class="diag-tech-body">
                    <span class="sql-diag-code" id="sql-diag-code"></span>
                    <span id="sql-diag-msg"></span>
                  </div>
                  <div class="sql-diag-hint" id="sql-diag-hint"></div>
                </details>
              </div>
            </div>
          </section>

          <div class="resizer-h" id="split-resizer" role="separator" aria-orientation="horizontal" aria-label="Resize SQL editor and results panels" aria-valuemin="20" aria-valuemax="80" aria-valuenow="45" tabindex="0"></div>

          <!-- Results & Visual Plan Pane -->
          <section class="results-pane" id="results-pane" aria-label="Query output">
            <div class="results-bar">
              <div class="results-tabs" role="tablist" aria-label="Result views">
                <button type="button" class="rtab" role="tab" id="rtab-results" data-rtab="results" aria-selected="true" aria-controls="rpanel-results">Results</button>
                <button type="button" class="rtab" role="tab" id="rtab-messages" data-rtab="messages" aria-selected="false" aria-controls="rpanel-messages">Statements</button>
                <button type="button" class="rtab" role="tab" id="rtab-plan" data-rtab="plan" aria-selected="false" aria-controls="rpanel-plan">Execution Plan</button>
              </div>
              <div class="results-meta">
                <span class="exec-badge" id="results-exec-badge" data-status="ready">Ready</span>
                <span id="results-summary" role="status" aria-live="polite">Ready</span>
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="btn-add-row" hidden>+ Add Row</button>
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="btn-copy-results" hidden>Copy</button>
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="btn-export-results-csv" hidden>CSV</button>
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="btn-export-results-json" hidden>JSON</button>
              </div>
            </div>

            <div class="result-set-tabs" id="result-set-tabs" role="tablist" aria-label="Multiple query result sets" hidden></div>

            <div class="results-body" id="rpanel-results" role="tabpanel" aria-labelledby="rtab-results">
              <div class="results-empty">
                <h3>Ready to execute SQL</h3>
                <p>Run a statement in the editor above or pick a table in the left explorer. All queries run inside your browser using the compiled RustDB WebAssembly engine.</p>
              </div>
            </div>
            <div class="results-body" id="rpanel-messages" role="tabpanel" aria-labelledby="rtab-messages" hidden></div>
            <div class="results-body" id="rpanel-plan" role="tabpanel" aria-labelledby="rtab-plan" hidden></div>
          </section>
        </div>
      </main>

      <div class="resizer-v" id="inspector-resizer" role="separator" aria-orientation="vertical" aria-label="Resize engine inspector" aria-valuemin="260" aria-valuemax="440" aria-valuenow="320" hidden tabindex="0"></div>

      <!-- Right Collapsible Inspector (hidden by default per CORE.md Section 8) -->
      <aside class="ide-inspector is-collapsed" id="ide-inspector" aria-label="Engine and storage inspector">
        <div class="inspector-tabs" role="tablist" aria-label="Inspector views">
          <button type="button" class="rtab" role="tab" data-itab="schema" aria-selected="true">Schema</button>
          <button type="button" class="rtab" role="tab" data-itab="trace" aria-selected="false">Trace</button>
          <button type="button" class="rtab" role="tab" data-itab="storage" aria-selected="false">Storage</button>
          <button type="button" class="rtab" role="tab" data-itab="limits" aria-selected="false">Limits</button>
          <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="btn-close-inspector" aria-label="Close inspector">Close</button>
        </div>
        <div class="inspector-scroll" id="inspector-content"></div>
      </aside>
    </div>

    <!-- Bottom Status Bar (Permanent Build & Runtime Indicator) -->
    <footer class="ide-statusbar" role="contentinfo">
      <div class="status-group">
        <span class="status-strong" id="status-storage-mode">Storage: IndexedDB</span>
        <span id="status-generation">gen -</span>
        <span id="status-save-state">Idle</span>
      </div>
      <div class="status-group status-group-right">
        <span id="status-engine-version" class="mono">Engine v${escapeHtml(manifest.engineVersion)}</span>
        <button type="button" class="status-link-btn mono" id="btn-build-info" aria-haspopup="dialog" aria-controls="dlg-build-info" title="Inspect application build, commit, runtime, and storage info">
          Commit ${escapeHtml(manifest.shortCommit || manifest.commit.slice(0, 7))}
        </button>
        <span class="hide-mobile" id="status-runtime-label">Runtime: WebAssembly</span>
        <button type="button" class="status-link-btn" id="btn-check-updates" title="Check whether a newer RustDB Web Studio deployment is live">Check for updates</button>
        <button type="button" class="status-link-btn hide-mobile" id="btn-status-backup" title="Download verified .rdb backup of active database" disabled>Backup DB</button>
        <span class="status-update-note" id="status-update-feedback" role="status" aria-live="polite"></span>
      </div>
    </footer>
  </div>

  <!-- Dialog: Build & Runtime Information -->
  <dialog class="ws-dialog" id="dlg-build-info" aria-labelledby="dlg-build-title">
    <div class="dialog-head">
      <h2 id="dlg-build-title">RustDB Web Studio Build Info</h2>
      <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-close-dialog="dlg-build-info">Close</button>
    </div>
    <div class="dialog-body">
      <dl class="insp-kv mono">
        <dt>Engine version</dt><dd id="build-info-engine">${escapeHtml(manifest.engineVersion)}</dd>
        <dt>Application commit</dt><dd id="build-info-commit">${escapeHtml(manifest.shortCommit || manifest.commit.slice(0, 7))}</dd>
        <dt>Full commit SHA</dt><dd id="build-info-commit-full">${escapeHtml(manifest.commit)}</dd>
        <dt>Build ID</dt><dd id="build-info-id">${escapeHtml(manifest.buildId)}</dd>
        <dt>Runtime</dt><dd id="build-info-runtime">WebAssembly (dedicated worker)</dd>
        <dt>Storage</dt><dd id="build-info-storage">IndexedDB</dd>
        <dt>Update status</dt><dd id="build-info-update-state">Not checked yet</dd>
      </dl>
      <div class="toolbar-group">
        <button type="button" class="ws-btn ws-btn-primary" id="btn-dlg-check-updates">Check for updates</button>
        <button type="button" class="ws-btn" id="btn-dlg-backup-db">Backup database (.rdb)</button>
      </div>
      <p class="field-hint">Checking for updates fetches the latest deployment manifest without modifying your IndexedDB databases or unsaved SQL tabs.</p>
    </div>
  </dialog>

  <!-- Dialog: Database Manager -->
  <dialog class="ws-dialog" id="dlg-databases" aria-labelledby="dlg-db-title">
    <div class="dialog-head">
      <h2 id="dlg-db-title">Browser Databases</h2>
      <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-close-dialog="dlg-databases">Close</button>
    </div>
    <div class="dialog-body">
      <form id="form-create-db" class="field-group">
        <label for="input-new-db-name">Create a new local database</label>
        <div class="onboarding-form-row">
          <input class="ws-input" id="input-new-db-name" type="text" maxlength="80" placeholder="e.g. analytics_sandbox" required>
          <select class="ws-select" id="select-new-db-template" aria-label="Initial database contents">
            <option value="empty">Empty database</option>
            <option value="starter">Sample starter tables</option>
            <option value="university">University demo dataset</option>
          </select>
          <button type="submit" class="ws-btn ws-btn-primary">Create</button>
        </div>
        <p class="field-hint">Each database is stored independently as a validated RUSTDB01 snapshot in browser IndexedDB.</p>
      </form>
      <div id="dlg-db-feedback" class="field-hint" role="status" aria-live="polite"></div>
      <ul class="db-manager-list" id="db-manager-list"></ul>
    </div>
  </dialog>

  <!-- Dialog: Create Table Wizard -->
  <dialog class="ws-dialog" id="dlg-create-table" aria-labelledby="dlg-table-title">
    <div class="dialog-head">
      <h2 id="dlg-table-title">Create Table</h2>
      <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-close-dialog="dlg-create-table">Close</button>
    </div>
    <form id="form-create-table">
      <div class="dialog-body">
        <div class="field-group">
          <label for="wizard-table-name">Table name</label>
          <input class="ws-input mono" id="wizard-table-name" type="text" maxlength="64" placeholder="e.g. tasks" required>
        </div>
        <div class="field-group">
          <div class="panel-head">
            <label>Columns</label>
            <button type="button" class="ws-btn ws-btn-sm" id="btn-wizard-add-col">+ Add Column</button>
          </div>
          <div id="wizard-columns-list" class="field-group"></div>
        </div>
        <div class="field-group">
          <label for="wizard-ddl-preview">Generated SQL preview</label>
          <pre class="insp-pre" id="wizard-ddl-preview"></pre>
        </div>
        <div id="wizard-error" class="sql-diag-code" role="alert" hidden></div>
      </div>
      <div class="dialog-foot">
        <button type="button" class="ws-btn" data-close-dialog="dlg-create-table">Cancel</button>
        <button type="button" class="ws-btn" id="btn-wizard-insert-sql">Insert SQL into Editor</button>
        <button type="submit" class="ws-btn ws-btn-primary">Create Table</button>
      </div>
    </form>
  </dialog>

  <!-- Dialog: Row Editor (Safe PK-bound Add / Edit Row) -->
  <dialog class="ws-dialog" id="dlg-row-editor" aria-labelledby="dlg-row-title">
    <div class="dialog-head">
      <h2 id="dlg-row-title">Edit Row</h2>
      <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-close-dialog="dlg-row-editor">Close</button>
    </div>
    <form id="form-row-editor">
      <div class="dialog-body">
        <div id="row-editor-fields" class="field-group"></div>
        <div class="field-group">
          <label>Generated SQL preview</label>
          <pre class="insp-pre" id="row-editor-sql-preview"></pre>
        </div>
        <div id="row-editor-error" class="sql-diag-code" role="alert" hidden></div>
      </div>
      <div class="dialog-foot">
        <button type="button" class="ws-btn" data-close-dialog="dlg-row-editor">Cancel</button>
        <button type="submit" class="ws-btn ws-btn-primary" id="btn-row-editor-submit">Apply Change</button>
      </div>
    </form>
  </dialog>

  <!-- Dialog: Import & Export (.rdb Backup/Restore + CSV Import) -->
  <dialog class="ws-dialog" id="dlg-io" aria-labelledby="dlg-io-title">
    <div class="dialog-head">
      <h2 id="dlg-io-title">Import, Export &amp; Backup</h2>
      <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-close-dialog="dlg-io">Close</button>
    </div>
    <div class="dialog-body">
      <section class="insp-card">
        <h3>Export Portable Backup (.rdb / SQL)</h3>
        <p class="field-hint">Export a verified RUSTDB01 binary snapshot that opens identically in native RustDB CLI, macOS Studio, or another browser.</p>
        <div class="toolbar-group">
          <button type="button" class="ws-btn ws-btn-primary" id="btn-export-rdb">Download .rdb Backup</button>
          <button type="button" class="ws-btn" id="btn-export-sql">Export Database SQL</button>
        </div>
      </section>

      <section class="insp-card">
        <h3>Import / Restore .rdb Snapshot</h3>
        <p class="field-hint">Files are decoded and verified inside the Web Worker before creating a new database or replacing the active one.</p>
        <div class="field-group">
          <label for="input-rdb-file">Choose .rdb file</label>
          <input class="ws-input" id="input-rdb-file" type="file" accept=".rdb,application/octet-stream">
        </div>
        <div id="rdb-preview-box" hidden>
          <pre class="insp-pre" id="rdb-preview-text"></pre>
          <div class="onboarding-form-row">
            <input class="ws-input" id="input-rdb-import-name" type="text" maxlength="80" placeholder="New database name">
            <button type="button" class="ws-btn ws-btn-primary" id="btn-rdb-import-new">Import as New DB</button>
            <button type="button" class="ws-btn ws-btn-danger" id="btn-rdb-import-replace">Replace Active DB</button>
          </div>
        </div>
      </section>

      <section class="insp-card">
        <h3>Import CSV into Table</h3>
        <p class="field-hint">Atomic all-or-nothing import supporting UTF-8 BOM, quoted commas, multiline fields, and explicit type mapping.</p>
        <div class="field-group">
          <label for="input-csv-file">Choose CSV file</label>
          <input class="ws-input" id="input-csv-file" type="file" accept=".csv,.tsv,.txt,text/csv">
        </div>
        <div class="onboarding-form-row">
          <label for="select-csv-delim">Delimiter</label>
          <select class="ws-select ws-select-sm" id="select-csv-delim">
            <option value=",">Comma (,)</option>
            <option value=";">Semicolon (;)</option>
            <option value="\t">Tab (TSV)</option>
          </select>
          <label class="check-inline"><input type="checkbox" id="chk-csv-header" checked> First row is header</label>
          <label for="input-csv-null">NULL token</label>
          <input class="ws-input ws-select-sm mono" id="input-csv-null" type="text" value="NULL" maxlength="16">
        </div>
        <div id="csv-preview-box" class="field-group" hidden>
          <div class="onboarding-form-row">
            <label for="input-csv-table">Target table name</label>
            <input class="ws-input mono" id="input-csv-table" type="text" maxlength="64" placeholder="imported_rows">
            <button type="button" class="ws-btn ws-btn-primary" id="btn-csv-commit">Import CSV Atomically</button>
          </div>
          <div id="csv-columns-map" class="field-group"></div>
          <pre class="insp-pre" id="csv-preview-text"></pre>
        </div>
        <div id="io-feedback" class="field-hint" role="status" aria-live="polite"></div>
      </section>
    </div>
  </dialog>

  <!-- Dialog: Command Palette (Ctrl/Cmd+K) -->
  <dialog class="ws-dialog" id="dlg-palette" aria-labelledby="dlg-palette-title">
    <div class="dialog-head">
      <h2 id="dlg-palette-title" class="sr-only">Command Palette</h2>
      <label class="sr-only" for="input-palette">Filter commands</label>
      <input class="ws-input" id="input-palette" type="search" placeholder="Type a command (e.g. new database, explain, export, theme)..." autocomplete="off">
      <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-close-dialog="dlg-palette">Esc</button>
    </div>
    <div class="dialog-body">
      <ul class="sidebar-list" id="palette-list" role="listbox" aria-label="Available commands"></ul>
    </div>
  </dialog>

  <!-- Dialog: Settings & Keyboard Shortcuts -->
  <dialog class="ws-dialog" id="dlg-settings" aria-labelledby="dlg-settings-title">
    <div class="dialog-head">
      <h2 id="dlg-settings-title">Workbench Settings &amp; Shortcuts</h2>
      <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-close-dialog="dlg-settings">Close</button>
    </div>
    <div class="dialog-body">
      <div class="field-group">
        <label for="range-editor-font">Editor font size (<span id="label-editor-font" class="mono">14px</span>)</label>
        <div class="onboarding-form-row">
          <input id="range-editor-font" type="range" min="12" max="22" step="1" value="14">
          <button type="button" class="ws-btn ws-btn-sm" id="btn-reset-font">Reset 14px</button>
        </div>
      </div>
      <div class="field-group">
        <label for="select-settings-script-policy">Default script error handling</label>
        <select class="ws-select" id="select-settings-script-policy">
          <option value="stop_on_error">Stop on first error (default, preserves earlier committed statements)</option>
          <option value="continue_on_error">Continue on error (independent statements only; pauses inside open transactions)</option>
          <option value="transactional">Run script in transaction (BEGIN / COMMIT / ROLLBACK all-or-nothing)</option>
        </select>
        <p class="field-hint">Continue on error may leave partial database changes from independent statements. Scripts with explicit BEGIN/COMMIT/ROLLBACK are never double-wrapped.</p>
      </div>
      <label class="check-inline">
        <input type="checkbox" id="chk-enable-history" checked>
        Save per-statement execution history locally in this browser (never sent over the network)
      </label>
      <label class="check-inline">
        <input type="checkbox" id="chk-csv-safe" checked>
        Spreadsheet-safe CSV export (prefix leading = + - @ cells to neutralize spreadsheet formulas)
      </label>
      <div class="insp-card">
        <div class="panel-head">
          <h3>Keyboard Shortcuts</h3>
          <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="btn-reset-shortcuts">Reset Defaults</button>
        </div>
        <p class="field-hint">Use Mod for Ctrl on Windows/Linux and Cmd on macOS, plus Shift or Alt (Option). Changes apply immediately.</p>
        <div class="shortcuts-editor" id="shortcuts-editor"></div>
        <div class="field-hint" id="shortcuts-feedback" role="status" aria-live="polite"></div>
      </div>
    </div>
  </dialog>

  <!-- Dialog: Confirm Destructive Action -->
  <dialog class="ws-dialog" id="dlg-confirm" aria-labelledby="dlg-confirm-title">
    <div class="dialog-head">
      <h2 id="dlg-confirm-title">Confirm Action</h2>
      <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-close-dialog="dlg-confirm">Cancel</button>
    </div>
    <form id="form-confirm">
      <div class="dialog-body">
        <p id="dlg-confirm-msg"></p>
        <pre class="insp-pre" id="dlg-confirm-detail" hidden></pre>
        <div class="field-group" id="dlg-confirm-type-wrap" hidden>
          <label for="input-confirm-name" id="label-confirm-name">Type database name to confirm deletion</label>
          <input class="ws-input mono" id="input-confirm-name" type="text" autocomplete="off">
        </div>
      </div>
      <div class="dialog-foot">
        <button type="button" class="ws-btn" id="btn-confirm-export-first" hidden>Export .rdb First</button>
        <button type="button" class="ws-btn" data-close-dialog="dlg-confirm">Cancel</button>
        <button type="submit" class="ws-btn ws-btn-danger" id="btn-confirm-ok">Confirm</button>
      </div>
    </form>
  </dialog>

  <script type="module" src="${escapeHtml(appUrl)}"></script>
</body>
</html>
`;
}
