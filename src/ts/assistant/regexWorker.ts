import { findLines } from './lineMatches'

export type RegexRequest = { source: string; lines: string[]; limit: number }

self.onmessage = ({ data: { source, lines, limit } }: MessageEvent<RegexRequest>) => {
  const pattern = new RegExp(source, 'i')
  self.postMessage(findLines(lines, line => line.search(pattern), limit))
}
