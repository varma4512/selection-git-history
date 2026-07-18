const vscode = require('vscode');
const path = require('path');
const { resolveRanges } = require('./rangeResolver');
const git = require('./gitService');
const { parseHunks, mapRangeToHead, mergeRanges } = require('./lineMapper');
const { parseLog } = require('./parser');
const { showHistory } = require('./panel');

/** Ask how many commits to show; returns a number or null if cancelled. */
async function pickCount() {
  const cfg = vscode.workspace.getConfiguration('selectionHistory');
  const def = cfg.get('defaultCount', 10);
  if (!cfg.get('askCountEachTime', true)) return def;

  const items = [10, 20, 30].map((n) => ({
    label: `${n} commits`,
    value: n,
    picked: n === def
  }));
  items.push({ label: 'Custom…', value: 'custom' });

  const choice = await vscode.window.showQuickPick(items, {
    placeHolder: 'How many commits to show?'
  });
  if (!choice) return null;
  if (choice.value !== 'custom') return choice.value;

  const input = await vscode.window.showInputBox({
    prompt: 'Number of commits',
    value: String(def),
    validateInput: (v) =>
      /^\d+$/.test(v) && Number(v) > 0 ? null : 'Enter a positive integer'
  });
  return input ? Number(input) : null;
}

async function showForSelection() {
  const target = await resolveRanges();
  if (!target) return;

  // Dirty-buffer guard: line remapping (below) works off the file on disk, so
  // unsaved edits still shift line numbers until saved.
  let dirtyWarned = target.isDirty;
  if (target.isDirty) {
    const pick = await vscode.window.showWarningMessage(
      'File has unsaved changes. Line numbers may not match the version on disk.',
      'Save & Continue',
      'Continue Anyway'
    );
    if (!pick) return;
    if (pick === 'Save & Continue') {
      const ed = vscode.window.activeTextEditor;
      if (ed) await ed.document.save();
      dirtyWarned = false;
    }
  }

  const count = await pickCount();
  if (count == null) return;

  const repoRoot = await git.getRepoRoot(target.fsPath);
  if (!repoRoot) {
    vscode.window.showErrorMessage('Selection History: this file is not inside a git repository.');
    return;
  }

  const relPath = path
    .relative(repoRoot, target.fsPath)
    .split(path.sep)
    .join('/');

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: 'Selection History',
      cancellable: true
    },
    async (progress, token) => {
      try {
        // git log -L resolves the range against HEAD, but the editor gave us
        // working-tree lines. Remap through the uncommitted diff so we ask
        // git about the right region even when the file has drifted from HEAD.
        progress.report({ message: 'Mapping lines to last commit…' });
        let hunks;
        try {
          hunks = parseHunks(await git.diffAgainstHead(repoRoot, relPath, token));
        } catch (err) {
          if (err.noHead) {
            vscode.window.showInformationMessage(
              'Selection History: this repository has no commits yet.'
            );
            return;
          }
          throw err;
        }

        // Remap every selection independently; a selection made entirely of
        // lines added after HEAD has no history and is dropped (counted so
        // the panel can say so).
        let anyShifted = false;
        let allExact = true;
        let dropped = 0;
        const mappedRanges = [];
        for (const r of target.ranges) {
          const m = mapRangeToHead(hunks, r.start, r.end);
          if (!m) {
            dropped++;
            continue;
          }
          if (m.start !== r.start || m.end !== r.end) anyShifted = true;
          if (!m.exact) allExact = false;
          mappedRanges.push({ start: m.start, end: m.end });
        }

        if (mappedRanges.length === 0) {
          vscode.window.showInformationMessage(
            'Selection History: the selected lines were all added after the last commit — no committed history for this region yet.'
          );
          return;
        }

        // Remapping can make ranges collide — merge before querying.
        const queryRanges = mergeRanges(mappedRanges);

        progress.report({ message: 'Reading region history…' });
        const raw = await git.logForRanges(repoRoot, relPath, queryRanges, count, token);
        const commits = parseLog(raw);
        const shallow = await git.isShallow(repoRoot);

        const remap =
          anyShifted || !allExact
            ? { ranges: queryRanges, exact: allExact }
            : null;

        showHistory(commits, {
          label: target.label,
          relPath,
          repoRoot,
          dirty: dirtyWarned,
          shallow,
          remap,
          dropped
        });
      } catch (err) {
        if (err && err.cancelled) return;
        const msg = (err && err.message) || String(err);
        if (/no match/i.test(msg)) {
          vscode.window.showInformationMessage(
            'Selection History: no history found for this region.'
          );
        } else if (/no such path|does not exist/i.test(msg)) {
          vscode.window.showInformationMessage(
            'Selection History: this file has never been committed — no history yet.'
          );
        } else if (/only .* lines/i.test(msg)) {
          vscode.window.showErrorMessage(
            'Selection History: line range is out of bounds for the committed file.'
          );
        } else {
          vscode.window.showErrorMessage(`Selection History: git error — ${msg}`);
        }
      }
    }
  );
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('selectionHistory.show', showForSelection)
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
