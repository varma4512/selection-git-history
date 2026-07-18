const { execFile } = require('child_process');
const path = require('path');

const SENTINEL = '\x1f'; // ASCII unit separator (%x1f in git format)

/**
 * Run a git command, resolve with stdout, reject with an Error carrying stderr.
 * Pass a vscode CancellationToken to kill the process on cancel — the
 * rejection then carries `cancelled: true`.
 */
function runGit(args, cwd, token) {
  return new Promise((resolve, reject) => {
    let cancelled = false;
    const child = execFile(
      'git',
      args,
      { cwd, maxBuffer: 20 * 1024 * 1024 }, // 20MB — big diffs
      (err, stdout, stderr) => {
        if (err) {
          if (cancelled) {
            const e = new Error('Cancelled');
            e.cancelled = true;
            return reject(e);
          }
          if (err.code === 'ENOENT') {
            const e = new Error('git executable not found — install git or add it to PATH.');
            e.enoent = true;
            return reject(e);
          }
          if (/maxBuffer/i.test(err.message || '')) {
            return reject(
              new Error('git output exceeded 20MB — try a smaller commit count.')
            );
          }
          const e = new Error((stderr || err.message || '').trim());
          e.stderr = stderr;
          return reject(e);
        }
        resolve(stdout);
      }
    );
    if (token) {
      token.onCancellationRequested(() => {
        cancelled = true;
        child.kill();
      });
    }
  });
}

/** Absolute repo root for a file, or null if the file isn't in a git repo. */
async function getRepoRoot(fsPath) {
  try {
    const out = await runGit(
      ['rev-parse', '--show-toplevel'],
      path.dirname(fsPath)
    );
    return out.trim() || null;
  } catch {
    return null;
  }
}

// Shallow-ness can't change mid-session without a fetch — cache per repo.
const shallowCache = new Map();

/** True if the repo is a shallow clone (history may be truncated). */
async function isShallow(repoRoot) {
  if (shallowCache.has(repoRoot)) return shallowCache.get(repoRoot);
  let shallow = false;
  try {
    const out = await runGit(
      ['rev-parse', '--is-shallow-repository'],
      repoRoot
    );
    shallow = out.trim() === 'true';
  } catch {
    shallow = false;
  }
  shallowCache.set(repoRoot, shallow);
  return shallow;
}

/**
 * `git diff -U0 HEAD -- <file>` — how the working tree differs from the last
 * commit. Empty string when identical (or file untracked). Rejects with
 * `noHead: true` when the repo has no commits yet.
 */
async function diffAgainstHead(repoRoot, relPath, token) {
  try {
    return await runGit(['diff', '-U0', 'HEAD', '--', relPath], repoRoot, token);
  } catch (err) {
    if (/bad revision|ambiguous argument/i.test(err.message || '')) {
      err.noHead = true;
    }
    throw err;
  }
}

/**
 * Fetch raw `git log -L` output for one or more line ranges (ranges are in
 * HEAD line numbers — remap working-tree lines first, see lineMapper.js).
 * git accepts multiple -L options in one invocation; the result is the union
 * of commits touching any range, each with per-region diff sections.
 * relPath must be repo-relative with forward slashes.
 * Returns raw stdout (parsed by parser.js).
 */
async function logForRanges(repoRoot, relPath, ranges, count, token) {
  const format = `${SENTINEL}CMT${SENTINEL}%H${SENTINEL}%an${SENTINEL}%ae${SENTINEL}%aI${SENTINEL}%s`;
  const args = [
    'log',
    ...ranges.map((r) => `-L${r.start},${r.end}:${relPath}`),
    '-n',
    String(count),
    `--format=${format}`,
    '-p'
  ];
  return runGit(args, repoRoot, token);
}

/** Full patch text for one commit — used by the panel's "open commit" action. */
function showCommit(repoRoot, hash) {
  return runGit(['show', '--stat', '--patch', hash], repoRoot);
}

module.exports = {
  runGit,
  getRepoRoot,
  isShallow,
  diffAgainstHead,
  logForRanges,
  showCommit,
  SENTINEL
};
