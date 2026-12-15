// One at a time in call order, since scripts may write chat variables, yielding between slices so
// scrolling and paint keep up. editDisplay can't wait on the user (alerts, sleep, LLM), so none blocks the rest.
const SLICE_MS = 8

let queue: Promise<unknown> = Promise.resolve()
let pending = 0
let sliceStart = 0

function yieldToBrowser(): Promise<void> {
    const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler
    if (scheduler?.yield) return scheduler.yield()
    // Unlike nested setTimeout, a message task isn't clamped to 4ms.
    return new Promise(resolve => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => {
            channel.port1.close()
            resolve()
        }
        channel.port2.postMessage(null)
    })
}

export function queueDisplayLua<T>(task: () => Promise<T>): Promise<T> {
    if (pending++ === 0) sliceStart = performance.now()
    const run = queue
        .then(async () => {
            if (performance.now() - sliceStart >= SLICE_MS) {
                await yieldToBrowser()
                sliceStart = performance.now()
            }
            return task()
        })
        .finally(() => {
            pending--
        })
    queue = run.catch(() => {})
    return run
}
