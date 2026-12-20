const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const chars = str => /^[\x00-\x7f]*$/.test(str) ? str.split('') : Array.from(graphemes.segment(str), part => part.segment)

// Longest common subsequence on the changed middle only. Bound the matrix even for generated code.
export function spans(left, right) {
  if (left.length + right.length > 8192) return [[[left,true]], [[right,true]]]
  const a = chars(left), b = chars(right)
  let start = 0, endA = a.length, endB = b.length
  while (start < endA && start < endB && a[start] === b[start]) start++
  while (endA > start && endB > start && a[endA-1] === b[endB-1]) { endA--; endB-- }
  const m = endA-start, n = endB-start
  const match = []
  if (m*n <= 100000 && m && n) {
    const width = n+1
    const lcs = new Uint16Array((m+1)*width)
    for (let i = m-1; i >= 0; i--) {
      for (let j = n-1; j >= 0; j--) {
        const k = i*width+j
        lcs[k] = a[i+start] === b[j+start] ? 1+lcs[k+width+1] : Math.max(lcs[k+1],lcs[k+width])
      }
    }
    for (let i = 0, j = 0; i < m && j < n;) {
      if (a[i+start] === b[j+start]) match.push([start+i++,start+j++])
      else if (lcs[i*width+j+width] >= lcs[i*width+j+1]) i++
      else j++
    }
  }
  function parts(seq, side) {
    const out = []
    let cursor = start, equal = 0
    for (const pair of [...match, [endA,endB]]) {
      const pos = pair[side]
      if (pos > cursor) {
        if (cursor > equal) out.push([seq.slice(equal,cursor).join(''),false])
        out.push([seq.slice(cursor,pos).join(''),true])
        equal = pos
      }
      cursor = pos+1
    }
    if (equal < seq.length) out.push([seq.slice(equal).join(''),false])
    return out
  }
  return [parts(a,0), parts(b,1)]
}

// Store the two layouts as references to shared line objects. Compute character spans only when visible.
export function parsePatch(patch) {
  const unified = [], split = [], hunks = [], meta = []
  const stats = { added: 0, removed: 0 }
  let a, b, minus = [], plus = []
  function flush() {
    for (let i = 0; i < Math.max(minus.length,plus.length); i++) {
      const l = minus[i], r = plus[i]
      if (l?.kind === 'del' && r?.kind === 'add') {
        l.pair = r.pair = [l,r]
      }
      split.push({ l,r })
    }
    minus = []; plus = []
  }
  if (!patch) return { unified, split, hunks, stats, meta: ['No textual changes'] }
  const lines = patch.split('\n')
  if (lines.at(-1) === '') lines.pop()
  if (lines.length > 150000) throw new Error('Diff exceeds the 150,000 line display limit.')
  for (const raw of lines) {
    const h = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (h) {
      flush()
      a = Number(h[1]); b = Number(h[2])
      const row = { kind:'hunk', text: raw, unified:unified.length, split:split.length }
      hunks.push(row); unified.push(row); split.push(row)
    } else if (raw.startsWith('diff --git ')) {
      flush(); a = undefined
    } else if (a === undefined) {
      if (!/^(index |--- |\+\+\+ )/.test(raw)) meta.push(raw)
    } else if (raw.startsWith('-')) {
      const row = { kind:'del', a:a++, text: raw.slice(1) }
      stats.removed++; minus.push(row); unified.push(row)
    } else if (raw.startsWith('+')) {
      const row = { kind:'add', b:b++, text:raw.slice(1) }
      stats.added++; plus.push(row); unified.push(row)
    } else if (raw.startsWith('\\ ') && (minus.length || plus.length)) {
      const note = { kind:'note', text:raw }
      unified.push(note)
      if (plus.length) plus.push(note)
      else minus.push(note)
    } else {
      flush()
      const row = raw.startsWith(' ') ? { kind:'ctx', a:a++, b:b++, text:raw.slice(1) } : { kind:'note', text:raw }
      unified.push(row); split.push({ l:row, r:row })
    }
  }
  flush()
  if (!hunks.length && !meta.length) meta.push('No textual changes')
  return { unified, split, hunks, stats, meta }
}
