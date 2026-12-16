import type { RevenantGenerationLifecycle } from '../types'

export type { RevenantGenerationLifecycle } from '../types'

export interface RevenantGenerationCoordinatorOptions<T> extends RevenantGenerationLifecycle {
    resultKeepsRegistrationOpen?: (result: T) => boolean
}

export interface CoordinatedRevenantGeneration<T> {
    // Registration transfers dispatch to the server; undefined means the request ended before registration.
    registered: Promise<string | undefined>
    result: Promise<T>
}

export function combineProviderStartedHandlers(
    ...handlers: Array<((startedAt: number) => void) | undefined>
): ((startedAt: number) => void) | undefined {
    const activeHandlers = handlers.filter((handler): handler is (startedAt: number) => void => !!handler)
    if (activeHandlers.length === 0) return undefined
    return startedAt => {
        for (const handler of activeHandlers) handler(startedAt)
    }
}

export function coordinateRevenantGeneration<T>(
    start: (lifecycle: Required<RevenantGenerationLifecycle>) => Promise<T>,
    options: RevenantGenerationCoordinatorOptions<T> = {},
): CoordinatedRevenantGeneration<T> {
    let registrationSettled = false
    let settleRegistration!: (jobId: string | undefined) => void
    const registered = new Promise<string | undefined>(resolve => {
        settleRegistration = resolve
    })
    const settleOnce = (jobId: string | undefined) => {
        if (registrationSettled) return
        registrationSettled = true
        settleRegistration(jobId)
    }

    const result = Promise.resolve().then(() =>
        start({
            onJobCreated(jobId, createdAt) {
                settleOnce(jobId)
                options.onJobCreated?.(jobId, createdAt)
            },
            onJobRegistrationUnavailable(error) {
                settleOnce(undefined)
                options.onJobRegistrationUnavailable?.(error)
            },
            onProviderStarted(startedAt) {
                options.onProviderStarted?.(startedAt)
            },
            onTerminal(terminal) {
                options.onTerminal?.(terminal)
            },
        }),
    )

    // A live stream handle precedes registration; wait for its transport to report the outcome.
    void result.then(
        value => {
            if (!options.resultKeepsRegistrationOpen?.(value)) settleOnce(undefined)
        },
        () => settleOnce(undefined),
    )

    return { registered, result }
}
