/** Runs tasks in order with bounded concurrency. A failure stops new tasks and is thrown once running ones settle. */
export async function runConcurrently<T>(
  tasks: (() => Promise<T>)[],
  maxConcurrent: number,
  onQueueChange?: (queued: number) => void,
): Promise<T[]> {
  const results = new Array<T>(tasks.length)
  const errors: unknown[] = []
  let next = 0
  onQueueChange?.(tasks.length)
  const worker = async () => {
    while (next < tasks.length && !errors.length) {
      const index = next++
      onQueueChange?.(tasks.length - next)
      try {
        results[index] = await tasks[index]()
      } catch (error) {
        errors.push(error)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, maxConcurrent) }, worker))
  if (errors.length) throw errors[0]
  return results
}
