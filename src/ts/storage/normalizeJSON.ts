type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

export function normalizeJSON(value: unknown, seen?: WeakSet<object>): JsonValue | undefined {
    if (value === null || value === undefined) return null
    if (typeof value !== 'object') {
        if (typeof value === 'number' && !isFinite(value)) return null
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
        return undefined
    }
    if (value instanceof Date) return value.toISOString()
    if (value instanceof RegExp || value instanceof Error) return {}
    if (!seen) seen = new WeakSet()
    if (seen.has(value)) {
        console.warn('[normalizeJSON] Circular reference detected and replaced with null')
        return null
    }
    seen.add(value)
    if (Array.isArray(value)) {
        const result: JsonValue[] = []
        for (const item of value) {
            if (item === undefined) {
                result.push(null)
            } else {
                const normalized = normalizeJSON(item, seen)
                result.push(normalized === undefined ? null : normalized)
            }
        }
        seen.delete(value)
        return result
    }
    const result: Record<string, JsonValue> = {}
    for (const key in value) {
        if (Object.prototype.hasOwnProperty.call(value, key)) {
            const propValue = value[key]
            if (propValue !== undefined) {
                const normalized = normalizeJSON(propValue, seen)
                if (normalized !== undefined) result[key] = normalized
            }
        }
    }
    seen.delete(value)
    return result
}
