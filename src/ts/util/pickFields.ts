export function pickFields<T>(value: unknown, fields: Iterable<string>): Partial<T> {
    const source = value && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : {}
    const result: Record<string, unknown> = {}
    for (const field of fields) {
        if (Object.hasOwn(source, field)) result[field] = source[field]
    }
    return result as Partial<T>
}
