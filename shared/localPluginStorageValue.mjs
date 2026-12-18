import { addExtension, Packr } from 'msgpackr'

const FORMAT_MAGIC = new Uint8Array([0x89, 0x4c, 0x50, 0x53]) // invalid UTF-8 + "LPS"
const FORMAT_VERSION = 1
const HEADER_LENGTH = FORMAT_MAGIC.length + 1
const BINARY_EXTENSION_TYPE = 100
const TYPED_VIEW_CONSTRUCTORS = new Map(
  [
    'Int8Array',
    'Uint8Array',
    'Uint8ClampedArray',
    'Int16Array',
    'Uint16Array',
    'Int32Array',
    'Uint32Array',
    'Float16Array',
    'Float32Array',
    'Float64Array',
    'BigInt64Array',
    'BigUint64Array',
  ].flatMap(name => (typeof globalThis[name] === 'function' ? [[name, globalThis[name]]] : [])),
)

class LocalPluginValueReference {
  constructor(value) {
    Object.assign(this, value)
  }
}

addExtension({
  Class: LocalPluginValueReference,
  type: BINARY_EXTENSION_TYPE,
  write(reference) {
    if (reference.kind === 'view') {
      return [FORMAT_VERSION, 'view', reference.viewName, reference.buffer, reference.byteOffset, reference.length]
    }
    return [FORMAT_VERSION, reference.kind, reference.type, reference.name, reference.lastModified, reference.bytes]
  },
  read(value) {
    if (value[0] !== FORMAT_VERSION) throw new TypeError('Unsupported local plugin binary value version')
    if (value[1] === 'view') {
      const [, , viewName, buffer, byteOffset, length] = value
      if (viewName === 'DataView') return new DataView(buffer, byteOffset, length)
      const View = TYPED_VIEW_CONSTRUCTORS.get(viewName)
      if (!View) throw new TypeError(`Unsupported local plugin typed view: ${viewName}`)
      return new View(buffer, byteOffset, length)
    }
    const [, kind, type, name, lastModified, bytes] = value
    const blob = new Blob([bytes], { type })
    if (kind === 'blob') return blob
    return new File([blob], name, { type, lastModified })
  },
})

const packr = new Packr({
  structuredClone: true,
  moreTypes: true,
  useBigIntExtension: true,
  useToJSON: false,
  copyBuffers: true,
})

function copyArrayBuffer(buffer, copies) {
  if (!(buffer instanceof ArrayBuffer)) throw new TypeError('Unsupported buffer type in local plugin storage')
  const existing = copies.get(buffer)
  if (existing) return existing
  const copy = buffer.slice(0)
  copies.set(buffer, copy)
  return copy
}

function snapshotValueGraph(value) {
  const snapshots = new WeakMap()
  const blobSnapshots = []

  function snapshot(value) {
    if (typeof value === 'function' || typeof value === 'symbol') {
      throw new TypeError(`A ${typeof value} cannot be stored in local plugin storage`)
    }
    if (value === null || typeof value !== 'object') return value
    const existing = snapshots.get(value)
    if (existing) return existing
    if (value instanceof Blob) {
      const isFile = value instanceof File
      const copy = new LocalPluginValueReference({
        kind: isFile ? 'file' : 'blob',
        bytes: null,
        type: value.type,
        name: isFile ? value.name : undefined,
        lastModified: isFile ? value.lastModified : undefined,
      })
      snapshots.set(value, copy)
      const byteSnapshot = value.arrayBuffer().then(bytes => {
        copy.bytes = new Uint8Array(bytes)
      })
      blobSnapshots.push(byteSnapshot)
      return copy
    }
    if (value instanceof Date) {
      const copy = new Date(value.getTime())
      snapshots.set(value, copy)
      return copy
    }
    if (value instanceof RegExp) {
      const copy = new RegExp(value.source, value.flags)
      snapshots.set(value, copy)
      return copy
    }
    if (value instanceof ArrayBuffer) return copyArrayBuffer(value, snapshots)
    if (ArrayBuffer.isView(value)) {
      const backingBuffer = copyArrayBuffer(value.buffer, snapshots)
      const viewName = Object.prototype.toString.call(value).slice(8, -1)
      const length = value instanceof DataView ? value.byteLength : value.length
      const copy = new LocalPluginValueReference({
        kind: 'view',
        viewName,
        buffer: backingBuffer,
        byteOffset: value.byteOffset,
        length,
      })
      snapshots.set(value, copy)
      return copy
    }
    if (value instanceof Map) {
      const copy = new Map()
      snapshots.set(value, copy)
      for (const [key, entryValue] of value) copy.set(snapshot(key), snapshot(entryValue))
      return copy
    }
    if (value instanceof Set) {
      const copy = new Set()
      snapshots.set(value, copy)
      for (const entryValue of value) copy.add(snapshot(entryValue))
      return copy
    }
    if (Array.isArray(value)) {
      const copy = new Array(value.length)
      snapshots.set(value, copy)
      for (let index = 0; index < value.length; index++) {
        if (Object.hasOwn(value, index)) copy[index] = snapshot(value[index])
      }
      return copy
    }
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError(`Unsupported object type in local plugin storage: ${value.constructor?.name ?? 'unknown'}`)
    }
    const copy = Object.create(prototype)
    snapshots.set(value, copy)
    for (const key of Object.keys(value)) copy[key] = snapshot(value[key])
    return copy
  }

  return { value: snapshot(value), blobSnapshots }
}

export async function encodeLocalPluginStorageValue(value) {
  const snapshot = snapshotValueGraph(value)
  await Promise.all(snapshot.blobSnapshots)
  const payload = packr.pack(snapshot.value)
  const encoded = new Uint8Array(HEADER_LENGTH + payload.length)
  encoded.set(FORMAT_MAGIC)
  encoded[FORMAT_MAGIC.length] = FORMAT_VERSION
  encoded.set(payload, HEADER_LENGTH)
  return encoded
}

/** @param {Uint8Array} bytes */
export function decodeLocalPluginStorageValue(bytes) {
  const hasMagic = bytes.length >= FORMAT_MAGIC.length && FORMAT_MAGIC.every((byte, index) => bytes[index] === byte)
  if (hasMagic) {
    if (bytes.length < HEADER_LENGTH || bytes[FORMAT_MAGIC.length] !== FORMAT_VERSION) {
      throw new TypeError('Unsupported local plugin storage value version')
    }
    return packr.unpack(bytes.subarray(HEADER_LENGTH))
  }
  return JSON.parse(new TextDecoder().decode(bytes))
}
