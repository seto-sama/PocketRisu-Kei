// Where each matching line matches first: its index in lines and the position within it.
export type LineMatch = [line: number, at: number]

export function findLines(lines: string[], find: (line: string) => number, limit: number) {
  const found: LineMatch[] = []
  for (let i = 0; i < lines.length && found.length < limit; i++) {
    const at = find(lines[i])
    if (at >= 0) found.push([i, at])
  }
  return found
}
