const vscode = require('vscode');
const crypto = require('crypto');
const git = require('./gitService');

let currentPanel = null;
let currentRepoRoot = null;

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Relative time from an ISO date, e.g. "3 days ago". */
function relDate(iso) {
  const then = new Date(iso).getTime();
  if (isNaN(then)) return iso;
  const s = Math.floor((Date.now() - then) / 1000);
  if (s < 0) return 'in the future'; // clock skew / bad committer clock
  const units = [
    ['year', 31536000],
    ['month', 2592000],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60]
  ];
  for (const [name, secs] of units) {
    const n = Math.floor(s / secs);
    if (n >= 1) return `${n} ${name}${n > 1 ? 's' : ''} ago`;
  }
  return 'just now';
}

/** Stable hue [0,360) from a string — same author always same color. */
function hueFor(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
  return h;
}

// File headers only — a deleted code line like "---foo" must NOT match,
// so we require the " a/", " b/" or " /dev/null" tail git always emits.
const FILE_HEADER = /^(diff |index |--- (a\/|"a\/|\/dev\/null)|\+\+\+ (b\/|"b\/|\/dev\/null))/;

/**
 * Render one commit's diff body as colored lines, counting adds/dels in the same pass.
 * @returns {{html:string, adds:number, dels:number}}
 */
function renderDiff(diff) {
  let adds = 0;
  let dels = 0;
  const html = diff
    .split('\n')
    .map((line) => {
      let cls = 'ctx';
      if (line.startsWith('@@')) cls = 'hunk';
      else if (FILE_HEADER.test(line)) cls = 'meta';
      else if (line.startsWith('+')) {
        cls = 'add';
        adds++;
      } else if (line.startsWith('-')) {
        cls = 'del';
        dels++;
      }
      return `<div class="dl ${cls}">${esc(line) || '&nbsp;'}</div>`;
    })
    .join('');
  return { html, adds, dels };
}

function commitRow(c, i) {
  const { html, adds, dels } = renderDiff(c.diff);
  const hue = hueFor(c.author);
  const badge =
    `<span class="badge">` +
    (adds ? `<span class="b-add">+${adds}</span>` : '') +
    (dels ? `<span class="b-del">−${dels}</span>` : '') +
    (!adds && !dels ? `<span class="b-none">no change</span>` : '') +
    `</span>`;

  return `
    <details class="commit"${i === 0 ? ' open' : ''}>
      <summary>
        <span class="node"></span>
        <a class="hash" data-hash="${esc(c.hash)}" title="Open full commit">${esc(c.shortHash)}</a>
        <span class="subject" title="${esc(c.subject)}">${esc(c.subject)}</span>
        ${badge}
        <span class="who" title="${esc(c.email || '')}">
          <span class="dot" style="background:hsl(${hue},60%,55%)"></span>${esc(c.author)}
        </span>
        <span class="when" title="${esc(c.date)}">${esc(relDate(c.date))}</span>
      </summary>
      <pre class="diff">${html}</pre>
    </details>`;
}

function stateCard(icon, text) {
  return `<div class="state"><span class="state-icon">${icon}</span>${esc(text)}</div>`;
}

function buildHtml(commits, meta) {
  const nonce = crypto.randomBytes(16).toString('base64');

  const notes = [];
  if (meta.dirty)
    notes.push(
      '⚠ File had unsaved changes when opened — line numbers may not match the last saved version.'
    );
  if (meta.remap) {
    const rangeText = meta.remap.ranges
      .map((r) => (r.start === r.end ? `L${r.start}` : `L${r.start}–L${r.end}`))
      .join(', ');
    notes.push(
      `ℹ File differs from the last commit — history computed for committed lines ${rangeText}` +
        (meta.remap.exact ? '.' : ' (nearest committed lines).')
    );
  }
  if (meta.dropped)
    notes.push(
      `ℹ ${meta.dropped} selection${meta.dropped > 1 ? 's were' : ' was'} skipped — those lines were added after the last commit.`
    );
  if (meta.shallow) notes.push('ℹ Shallow clone — history may be incomplete.');
  const noteHtml = notes.length
    ? `<div class="notes">${notes
        .map((n) => `<div>${esc(n)}</div>`)
        .join('')}</div>`
    : '';

  const body =
    commits.length === 0
      ? stateCard('○', 'No commits touched this region.')
      : `<div class="commits">${commits.map(commitRow).join('')}</div>`;

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  :root { --rail: var(--vscode-panel-border, #3c3c3c);
          --bg: var(--vscode-editor-background, #1e1e1e);
          --card: var(--vscode-editorWidget-background, #252526); }
  * { box-sizing: border-box; }
  html, body { background: var(--bg); }
  body { font-family: var(--vscode-font-family); font-size: 13px; margin: 0;
         color: var(--vscode-foreground); }
  .header { position: sticky; top: 0; z-index: 3; padding: 10px 14px 8px;
            background: var(--bg); border-bottom: 1px solid var(--rail); }
  h2 { font-size: 14px; margin: 0 0 2px; font-weight: 600; }
  .sub { color: var(--vscode-descriptionForeground); font-size: 12px; }
  .notes { margin-top: 8px; background: var(--vscode-inputValidation-warningBackground, rgba(255,200,0,.1));
           border-left: 3px solid var(--vscode-editorWarning-foreground, orange);
           padding: 6px 10px; font-size: 12px; border-radius: 2px; }

  .commits { padding: 10px 14px 20px 22px; position: relative; }
  /* timeline rail */
  .commits::before { content: ''; position: absolute; left: 14px; top: 14px; bottom: 20px;
                     width: 2px; background: var(--rail); }

  .commit { position: relative; border: 1px solid var(--rail); border-radius: 5px;
            margin-bottom: 8px; background: var(--card); overflow: hidden; }
  .node { position: absolute; left: -12px; top: 11px; width: 9px; height: 9px; border-radius: 50%;
          background: var(--vscode-textLink-foreground, #4fc1ff);
          box-shadow: 0 0 0 2px var(--bg); z-index: 1; }

  summary { cursor: pointer; padding: 7px 10px; display: flex; gap: 8px; align-items: baseline;
            list-style: none; background: var(--card); }
  summary::-webkit-details-marker { display: none; }
  summary:hover { background: var(--vscode-list-hoverBackground, rgba(255,255,255,.05)); }

  .hash { font-family: var(--vscode-editor-font-family); font-size: 11px;
          color: var(--vscode-textLink-foreground); flex: 0 0 auto; cursor: pointer;
          background: var(--vscode-textBlockQuote-background, rgba(255,255,255,.06));
          padding: 1px 6px; border-radius: 3px; text-decoration: none; }
  .hash:hover { text-decoration: underline; }
  .subject { flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .badge { flex: 0 0 auto; font-family: var(--vscode-editor-font-family); font-size: 11px;
           display: inline-flex; gap: 5px; }
  .b-add { color: var(--vscode-gitDecoration-addedResourceForeground, #4caf50); }
  .b-del { color: var(--vscode-gitDecoration-deletedResourceForeground, #f44336); }
  .b-none { color: var(--vscode-descriptionForeground); }
  .who { flex: 0 0 auto; color: var(--vscode-descriptionForeground); font-size: 11px;
         display: inline-flex; align-items: center; gap: 4px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
  .when { flex: 0 0 auto; color: var(--vscode-descriptionForeground); font-size: 11px;
          min-width: 74px; text-align: right; }

  .diff { margin: 0; padding: 8px 10px; border-top: 1px solid var(--rail);
          overflow-x: auto; font-family: var(--vscode-editor-font-family); font-size: 12px;
          line-height: 1.45; background: var(--bg); }
  .dl { white-space: pre; }
  .add { color: var(--vscode-gitDecoration-addedResourceForeground, #4caf50);
         background: rgba(76,175,80,.08); }
  .del { color: var(--vscode-gitDecoration-deletedResourceForeground, #f44336);
         background: rgba(244,67,54,.08); }
  .hunk { color: var(--vscode-textLink-foreground, #4fc1ff); }
  .meta { color: var(--vscode-descriptionForeground); }

  .state { display: flex; align-items: center; gap: 8px; margin: 20px 14px;
           padding: 16px; border: 1px dashed var(--rail); border-radius: 6px;
           color: var(--vscode-descriptionForeground); justify-content: center; }
  .state-icon { font-size: 16px; }
</style></head>
<body>
  <div class="header">
    <h2>History: ${esc(meta.label)}</h2>
    <div class="sub">${esc(meta.relPath)} &middot; ${commits.length} commit(s)</div>
    ${noteHtml}
  </div>
  ${body}
  <script nonce="${nonce}">
    const vscodeApi = acquireVsCodeApi();
    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-hash]');
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      vscodeApi.postMessage({ type: 'openCommit', hash: el.getAttribute('data-hash') });
    });
  </script>
</body></html>`;
}

// Read-only virtual documents for commit patches — unlike untitled docs,
// closing one never prompts "do you want to save?".
const SCHEME = 'selection-history';
const commitContent = new Map(); // uriString -> patch text (bounded, see below)
let providerRegistered = false;

function ensureContentProvider() {
  if (providerRegistered) return;
  providerRegistered = true;
  vscode.workspace.registerTextDocumentContentProvider(SCHEME, {
    provideTextDocumentContent: (uri) => commitContent.get(uri.toString()) || ''
  });
}

/** Open one commit's full patch in a read-only diff editor. */
async function openCommit(hash) {
  if (!currentRepoRoot) return;
  try {
    ensureContentProvider();
    const text = await git.showCommit(currentRepoRoot, hash);
    const uri = vscode.Uri.parse(`${SCHEME}:commit ${hash.slice(0, 8)}.diff`);
    commitContent.set(uri.toString(), text);
    // Cap cached patches so long sessions don't accumulate memory.
    if (commitContent.size > 20) {
      commitContent.delete(commitContent.keys().next().value);
    }
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.languages.setTextDocumentLanguage(doc, 'diff');
    await vscode.window.showTextDocument(doc, { preview: true });
  } catch (err) {
    vscode.window.showErrorMessage(
      `Selection History: could not open commit — ${(err && err.message) || err}`
    );
  }
}

/** Show (or reuse) the history panel. */
function showHistory(commits, meta) {
  currentRepoRoot = meta.repoRoot || null;

  const column = vscode.ViewColumn.Beside;
  if (currentPanel) {
    currentPanel.reveal(column);
  } else {
    currentPanel = vscode.window.createWebviewPanel(
      'selectionHistory',
      'Selection History',
      column,
      { enableScripts: true } // HTML is cheap to rebuild — no retainContextWhenHidden
    );
    currentPanel.webview.onDidReceiveMessage((msg) => {
      if (msg && msg.type === 'openCommit' && msg.hash) openCommit(msg.hash);
    });
    currentPanel.onDidDispose(() => {
      currentPanel = null;
      currentRepoRoot = null;
    });
  }
  currentPanel.title = `History: ${meta.label}`;
  currentPanel.webview.html = buildHtml(commits, meta);
}

module.exports = { showHistory };
