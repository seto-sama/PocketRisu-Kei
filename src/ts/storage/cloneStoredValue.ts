export function cloneStoredValue<T>(value: T): T {
    if (value === null || typeof value !== 'object') return value
    try {
        return structuredClone(value)
    } catch {
        // Reactive proxies can still be copied in their persisted JSON form.
        return JSON.parse(JSON.stringify(value)) as T
    }
}
