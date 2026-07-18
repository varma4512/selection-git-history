const vscode = require('vscode');
const { mergeRanges } = require('./lineMapper');

const FUNCTION_KINDS = new Set([
  vscode.SymbolKind.Function,
  vscode.SymbolKind.Method,
  vscode.SymbolKind.Constructor
]);

/** Recursively find the smallest function/method symbol whose range contains `line`. */
function findEnclosingSymbol(symbols, line, best) {
  for (const sym of symbols || []) {
    const r = sym.range || (sym.location && sym.location.range);
    if (!r) continue;
    if (r.start.line <= line && r.end.line >= line) {
      if (FUNCTION_KINDS.has(sym.kind)) {
        const span = r.end.line - r.start.line;
        if (!best || span < best.span) best = { range: r, name: sym.name, span };
      }
      if (sym.children && sym.children.length) {
        best = findEnclosingSymbol(sym.children, line, best);
      }
    }
  }
  return best;
}

function fmtRange(r) {
  return r.start === r.end ? `L${r.start}` : `L${r.start}–L${r.end}`;
}

/**
 * Resolve every selection/cursor in the active editor into 1-based line ranges.
 * Overlapping/adjacent ranges are merged. Returns null (after showing a
 * message) if there's no usable editor.
 *
 * @returns {Promise<{fsPath, ranges: Array<{start,end}>, label, isDirty} | null>}
 */
async function resolveRanges() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showWarningMessage('Selection History: no active editor.');
    return null;
  }

  const { document } = editor;
  if (document.uri.scheme !== 'file') {
    vscode.window.showWarningMessage('Selection History: works only on files on disk.');
    return null;
  }

  // Symbols fetched once, shared by every empty selection that needs snapping.
  let symbols = null;
  let symbolsLoaded = false;
  async function getSymbols() {
    if (!symbolsLoaded) {
      symbolsLoaded = true;
      try {
        symbols = await vscode.commands.executeCommand(
          'vscode.executeDocumentSymbolProvider',
          document.uri
        );
      } catch {
        symbols = null; // no symbol server — fall back to cursor lines
      }
    }
    return symbols;
  }

  const ranges = [];
  const snapLabels = [];
  for (const selection of editor.selections) {
    let startLine = selection.start.line;
    let endLine = selection.end.line;
    let label = null;

    // A selection ending at column 0 visually stops at the previous line's end —
    // don't grab that trailing empty line. (Guard so we never invert the range.)
    if (selection.end.character === 0 && endLine > startLine) {
      endLine = endLine - 1;
    }

    // Snap to the enclosing function ONLY for a bare cursor (nothing highlighted).
    // Any real selection — even a single line — is honored exactly as selected.
    if (selection.isEmpty) {
      const hit = findEnclosingSymbol(await getSymbols(), selection.active.line, null);
      if (hit) {
        startLine = hit.range.start.line;
        endLine = hit.range.end.line;
        label = hit.name;
      }
    }

    // git line numbers are 1-based; VS Code positions are 0-based.
    ranges.push({ start: startLine + 1, end: endLine + 1 });
    if (label) snapLabels.push(label);
  }

  const merged = mergeRanges(ranges);

  // Label: single snapped function keeps its name; otherwise the merged ranges.
  const label =
    merged.length === 1 && snapLabels.length === 1
      ? snapLabels[0]
      : merged.map(fmtRange).join(', ');

  return {
    fsPath: document.uri.fsPath,
    ranges: merged,
    label,
    isDirty: document.isDirty
  };
}

module.exports = { resolveRanges };
