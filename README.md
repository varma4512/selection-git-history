<div align="center">

# 🕓 Selection History

### See the git history of *exactly* the code you selected — not the whole file.

[![VS Code](https://img.shields.io/badge/VS%20Code-1.75+-007ACC?logo=visualstudiocode&logoColor=white)](https://code.visualstudio.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-3da639.svg)](LICENSE.txt)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-blueviolet)](package.json)
[![Made with git log -L](https://img.shields.io/badge/powered%20by-git%20log%20--L-f05032?logo=git&logoColor=white)](#how-it-works)

Highlight some lines — or just click inside a function — and instantly see the last *N* commits that touched **that region**, each with author, date, message, and the scoped diff.

</div>

---

## 💡 Why

`git log <file>` drowns you in the whole file's history. But you usually have one question: *"who last changed **these lines**, and why?"*

**Selection History** answers exactly that. It's built on `git log -L<start>,<end>:<file>`, so git follows your chosen line range **across edits, moves, and renames** — giving you true region-level history right inside the editor.

---

## ✨ Features

| | |
|---|---|
| 🎯 **Select-and-go** | Highlight code, or just drop your cursor in a function — it snaps to the whole enclosing function automatically. |
| 🧵 **Multi-cursor aware** | Every selection contributes its own range; the panel shows the union of commits touching any of them. |
| 📜 **Timeline panel** | A themed side panel with color-coded authors, relative dates, `+`/`−` change counts, and the region diff inline. |
| 🔍 **Full-patch drill-down** | Click any commit hash to open its complete patch in a read-only editor. |
| ✏️ **Survives uncommitted edits** | Saved-but-uncommitted changes are remapped to HEAD automatically; unsaved changes offer **Save & Continue**. |
| 🧭 **Honest about gaps** | New lines, shallow clones, and empty repos each get a clear note instead of a wrong or silent answer. |

---

## 🚀 Quick start

### Install

**Command line**
```bash
code --install-extension selection-history-0.2.0.vsix
```

**From UI**
- **open the vscode → click on Extensions (left side in vscode) → click on three dots icon → Install from VSIX → pick the `.vsix`.**

> An "unverified publisher" warning is normal for a side-loaded extension — accept and continue.

### Use

1. Open a file inside a git repo.
2. **Select** some code, or **click inside a function**.
3. Trigger it:
   - ⌨️ `Ctrl+Alt+H`  (`Cmd+Alt+H` on Mac)
   - 🖱️ Right-click → **Show History for Selection**
   - 🔎 Command Palette → **Selection History: Show History for Selection**
4. Choose how many commits (10 / 20 / 30 / custom).
5. The panel opens beside your editor — click a hash for the full patch.

---

## 🛠 How it works

```
 selection ─► rangeResolver ─► lineMapper ─► gitService ─► parser ─► panel
             to line ranges   remap to HEAD  git log -L    parse    webview
```

- **`rangeResolver.js`** — turns each selection/cursor into 1-based line ranges (overlaps merged). A bare cursor snaps to its enclosing function via the document symbol provider, falling back to the cursor line when no language server is present.
- **`lineMapper.js`** — the clever bit: `git log -L` counts lines against **HEAD**, but the editor gives you *working-tree* lines. This parses `git diff -U0 HEAD` hunks and shifts your range so uncommitted edits never silently point you at the wrong region.
- **`gitService.js`** — locates the repo root and runs `git log -L<s>,<e>:<file> -n <N> -p` with an ASCII unit-separator format for unambiguous parsing. Cancellable (kills the child process), with friendly errors for missing git or oversized output.
- **`parser.js`** — splits the sentinel-delimited log into `{hash, author, email, date, subject, diff}` records.
- **`panel.js`** — renders a CSP-hardened webview (nonce'd scripts): a collapsible commit timeline with colored diffs and click-to-open full patches.

**Zero runtime dependencies. No build step.** It's plain JavaScript — VS Code runs `src/extension.js` directly.

---

## ⚙️ Settings

| Setting | Default | Description |
|---|---|---|
| `selectionHistory.defaultCount` | `10` | Default number of commits to show (any positive integer). |
| `selectionHistory.askCountEachTime` | `true` | Prompt for the count on each run. Set `false` to always use `defaultCount`. |

---

## 📋 Known limitations

- **Unsaved edits** shift line numbers — the extension warns and offers **Save & Continue**.
- **Lines added after the last commit** have no history yet — the panel says so rather than guessing.
- A function moved to a **different file** breaks the trail at the move point.
- **Function snapping** needs a language server for that language; otherwise it falls back to the cursor line.
- **Shallow clones** may have truncated history — a note is shown.

---

## 🏗 Development

```bash
git clone <your-repo-url>
cd selection-git-history
code .          # then press F5 to launch an Extension Development Host
npm run package # build a fresh .vsix
```

No `npm install` needed for the extension itself — it has no runtime dependencies.

---

## 📄 License

[MIT](LICENSE.txt) © 2026 Bhavin
