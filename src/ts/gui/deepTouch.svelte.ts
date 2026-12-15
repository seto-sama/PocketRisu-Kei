// Match snapshot dependencies without cloning: own keys for objects, length and indices for arrays.
// Keep its fallback for non-plain values, where methods such as toJSON may read reactive state.
function isPlainObject(value: object): boolean {
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

export function deepTouch(value: unknown, seen?: WeakSet<object>): void {
    if (value === null || typeof value !== 'object') return
    if (!seen) seen = new WeakSet()
    if (seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) {
        const len = value.length
        for (let i = 0; i < len; i++) deepTouch(value[i], seen)
    } else if (isPlainObject(value)) {
        for (const key of Object.keys(value)) deepTouch(value[key], seen)
    } else {
        $state.snapshot(value)
    }
}
