// The words that differ between two texts, for the compare view: each side is its words with the ones the other
// side does not have (in that place) marked. A longest common run of words, so a moved sentence shows as changed.
export interface Piece {
  text: string
  changed: boolean
}

const wordsOf = (text: string): string[] => text.split(/\s+/).filter((word) => word !== '')

export function diffWords(left: string, right: string): { left: Piece[]; right: Piece[] } {
  const a = wordsOf(left)
  const b = wordsOf(right)
  // Longest common subsequence table, from the ends.
  const table: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  )
  for (let i = a.length - 1; i >= 0; i -= 1)
    for (let j = b.length - 1; j >= 0; j -= 1)
      table[i]![j] =
        a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
  const out = { left: [] as Piece[], right: [] as Piece[] }
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.left.push({ text: a[i]!, changed: false })
      out.right.push({ text: b[j]!, changed: false })
      i += 1
      j += 1
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) {
      out.left.push({ text: a[i]!, changed: true })
      i += 1
    } else {
      out.right.push({ text: b[j]!, changed: true })
      j += 1
    }
  }
  for (; i < a.length; i += 1) out.left.push({ text: a[i]!, changed: true })
  for (; j < b.length; j += 1) out.right.push({ text: b[j]!, changed: true })
  return out
}
