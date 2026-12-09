/**
 * Lightweight line-level LCS diff helper for comparing original prompt text
 * against a proposed AI polish draft before the user decides whether to accept.
 */

const MAX_LCS_LINES = 400

/**
 * Compute ordered line diff entries between `before` and `after`.
 * Falls back to block del/add when either side exceeds 400 lines.
 * @param {string} before
 * @param {string} after
 * @returns {Array<{ kind: 'same' | 'add' | 'del', text: string }>}
 */
export function computeLineDiff(before, after) {
  const a = String(before ?? '').replace(/\r\n?/g, '\n').split('\n')
  const b = String(after ?? '').replace(/\r\n?/g, '\n').split('\n')
  if (a.length > MAX_LCS_LINES || b.length > MAX_LCS_LINES) {
    return [
      ...a.map(text => ({ kind: 'del', text })),
      ...b.map(text => ({ kind: 'add', text })),
    ]
  }
  const m = a.length
  const n = b.length
  const cols = n + 1
  const dp = new Int32Array((m + 1) * cols)
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i * cols + j] = a[i] === b[j]
        ? dp[(i + 1) * cols + (j + 1)] + 1
        : Math.max(dp[(i + 1) * cols + j], dp[i * cols + (j + 1)])
    }
  }
  const out = []
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i] })
      i += 1
      j += 1
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      out.push({ kind: 'del', text: a[i] })
      i += 1
    } else {
      out.push({ kind: 'add', text: b[j] })
      j += 1
    }
  }
  while (i < m) out.push({ kind: 'del', text: a[i++] })
  while (j < n) out.push({ kind: 'add', text: b[j++] })
  return out
}

/**
 * Count added and removed lines in a diff output.
 * @param {Array<{ kind: 'same' | 'add' | 'del', text: string }>} lines
 */
export function diffSummary(lines) {
  let added = 0
  let removed = 0
  for (const line of lines || []) {
    if (line.kind === 'add') added += 1
    else if (line.kind === 'del') removed += 1
  }
  return { added, removed }
}
