import type { LineMatch } from './lineMatches'
import type { RegexRequest } from './regexWorker'
import { ToolError } from './toolError'

const TIMEOUT = 3000

// A model-written pattern can backtrack for minutes, so it runs where it can be stopped.
export function searchRegex(request: RegexRequest): Promise<LineMatch[]> {
  try {
    new RegExp(request.source, 'i')
  } catch (error) {
    throw new ToolError(error instanceof Error ? error.message : 'Invalid regex')
  }
  const worker = new Worker(new URL('./regexWorker.ts', import.meta.url), { type: 'module' })
  return new Promise<LineMatch[]>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ToolError('The regex took too long. Simplify it')), TIMEOUT)
    worker.onmessage = ({ data }) => {
      clearTimeout(timer)
      resolve(data)
    }
    worker.onerror = () => {
      clearTimeout(timer)
      reject(new ToolError('The regex search failed'))
    }
    worker.postMessage(request)
  }).finally(() => worker.terminate())
}
