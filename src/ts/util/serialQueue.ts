export function createSerialQueue() {
  let pending: Promise<unknown> = Promise.resolve()
  return <T>(task: () => Promise<T>) => {
    const result = pending.then(task)
    pending = result.catch(() => {})
    return result
  }
}
