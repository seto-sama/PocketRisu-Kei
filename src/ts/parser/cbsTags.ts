export function findCbsClose(text: string, open: number): number {
  let depth = 0
  for (let i = open; i < text.length - 1; i++) {
    if (text.startsWith('{{', i)) {
      depth++
      i++
    } else if (text.startsWith('}}', i)) {
      if (--depth === 0) return i
      i++
    }
  }
  return -1
}
