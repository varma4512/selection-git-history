/**
 * Map working-tree line numbers to the corresponding lines in HEAD.
 *
 * `git log -L<start>,<end>:<file>` resolves the range against HEAD, but the
 * editor gives us working-tree line numbers. If the file has uncommitted
 * changes the two drift apart. We parse `git diff -U0 HEAD -- <file>` hunks
 * and shift the requested range so it lands on the right committed lines.
 */

/**
 * Parse unified-diff hunk headers: `@@ -oldStart[,oldCount] +newStart[,newCount] @@`.
 * Missing count means 1. A count of 0 marks a pure insertion/deletion point.
 *
 * @returns {Array<{oldStart:number, oldCount:number, newStart:number, newCount:number}>}
 */
function parseHunks(diffText) {
  const hunks = [];
  const re = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm;
  let m;
  while ((m = re.exec(diffText || ''))) {
    hunks.push({
      oldStart: Number(m[1]),
      oldCount: m[2] === undefined ? 1 : Number(m[2]),
      newStart: Number(m[3]),
      newCount: m[4] === undefined ? 1 : Number(m[4])
    });
  }
  return hunks;
}

/**
 * Map one working-tree ("new") line to a HEAD ("old") line.
 *
 * - Line untouched by any hunk → exact mapping (shift by accumulated offset).
 * - Line inside a modified hunk → nearest old line of that hunk
 *   (`bias` picks the hunk's first or last old line), flagged inexact.
 * - Line inside a pure insertion (no old lines) → `line: null`; caller decides.
 */
function mapLineNewToOld(hunks, n, bias) {
  let offset = 0;
  for (const h of hunks) {
    const insideNew = h.newCount > 0 && n >= h.newStart && n < h.newStart + h.newCount;
    if (insideNew) {
      if (h.oldCount === 0) return { line: null, exact: false, hunk: h };
      return {
        line: bias === 'end' ? h.oldStart + h.oldCount - 1 : h.oldStart,
        exact: false,
        hunk: h
      };
    }
    // Hunk entirely before n? (a pure deletion occupies no new lines; it sits
    // just after newStart, so it's "before" only when n is past that point)
    const before = h.newCount > 0 ? n >= h.newStart + h.newCount : n > h.newStart;
    if (before) offset += h.oldCount - h.newCount;
  }
  return { line: n + offset, exact: true, hunk: null };
}

/**
 * Map a working-tree line range to HEAD.
 *
 * @returns {{start:number, end:number, exact:boolean} | null}
 *   null when the whole range was added after HEAD (nothing to show history for).
 */
function mapRangeToHead(hunks, startLine, endLine) {
  if (!hunks || hunks.length === 0) {
    return { start: startLine, end: endLine, exact: true };
  }

  const s = mapLineNewToOld(hunks, startLine, 'start');
  const e = mapLineNewToOld(hunks, endLine, 'end');

  let start = s.line;
  let end = e.line;

  // Endpoint fell inside a pure insertion: snap to the nearest committed line
  // on the inside of the range (start → line after the insertion point,
  // end → line before it).
  if (start === null) start = s.hunk.oldStart + 1;
  if (end === null) end = e.hunk.oldStart;

  start = Math.max(1, start);
  if (start > end) return null; // entire range is new since HEAD

  return { start, end, exact: s.exact && e.exact };
}

/**
 * Merge overlapping or adjacent 1-based inclusive ranges `{start, end}`.
 * Multi-cursor selections (especially after function snapping or HEAD
 * remapping) can collide; git accepts overlapping -L ranges but merged
 * ranges make labels and notes readable.
 */
function mergeRanges(ranges) {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + 1) {
      last.end = Math.max(last.end, r.end);
    } else {
      out.push({ start: r.start, end: r.end });
    }
  }
  return out;
}

module.exports = { parseHunks, mapRangeToHead, mapLineNewToOld, mergeRanges };
