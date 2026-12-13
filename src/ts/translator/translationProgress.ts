// A remounted message can join after the last update but before the task settles.
export function createTranslationProgress<T>() {
    const listeners = new Set<(value: T) => void>()
    let latest: T | undefined

    return {
        publish(value: T) {
            if (value === latest) return
            latest = value
            listeners.forEach(listener => listener(value))
        },
        subscribe(listener: (value: T) => void) {
            listeners.add(listener)
            if (latest !== undefined) listener(latest)
            return () => listeners.delete(listener)
        },
    }
}
