const { SENTINEL } = require('./gitService');

/**
 * Parse `git log -L ... --format=<sentinel>CMT<sentinel>%H...%s -p` output.
 *
 * Each commit record starts with:
 *   \x1f CMT \x1f hash \x1f author \x1f email \x1f date \x1f subject \n
 * followed by the region diff, up to the next record marker.
 *
 * @returns {Array<{hash,shortHash,author,email,date,subject,diff}>}
 */
function parseLog(raw) {
  if (!raw || !raw.trim()) return [];

  const marker = `${SENTINEL}CMT${SENTINEL}`;
  // Split into chunks, each beginning right after a marker.
  const chunks = raw.split(marker).filter((c) => c.length > 0);

  const commits = [];
  for (const chunk of chunks) {
    // Header line = hash \x1f author \x1f email \x1f date \x1f subject, then \n, then diff.
    const nl = chunk.indexOf('\n');
    const headerLine = nl === -1 ? chunk : chunk.slice(0, nl);
    const body = nl === -1 ? '' : chunk.slice(nl + 1);

    const fields = headerLine.split(SENTINEL);
    if (fields.length < 5) continue; // malformed, skip

    const [hash, author, email, date, ...subjectParts] = fields;
    const subject = subjectParts.join(SENTINEL); // subject may contain no sentinel, but be safe

    commits.push({
      hash,
      shortHash: hash.slice(0, 8),
      author,
      email,
      date, // ISO-8601
      subject,
      diff: body.replace(/\s+$/, '')
    });
  }
  return commits;
}

module.exports = { parseLog };
