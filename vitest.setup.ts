import { vi } from 'vitest'

vi.mock(import('katex'), () => ({}))

// Node's unconfigured localStorage accessor can shadow happy-dom's implementation.
// Replace it with in-memory storage when the DOM is available.
Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    enumerable: true,
    value: typeof document === 'undefined' ? undefined : new Storage(),
})

// DOMPurify reads Node.prototype.nodeName to resist clobbering, but happy-dom
// returns an empty name there. Forward to the subclass getter to preserve tags.
if (typeof Node !== 'undefined') {
    Object.defineProperty(Node.prototype, 'nodeName', {
        configurable: true,
        get(this: Node) {
            for (let proto = Object.getPrototypeOf(this); proto && proto !== Node.prototype; proto = Object.getPrototypeOf(proto)) {
                const getter = Object.getOwnPropertyDescriptor(proto, 'nodeName')?.get
                if (getter) return getter.call(this)
            }
            return ''
        },
    })
}
