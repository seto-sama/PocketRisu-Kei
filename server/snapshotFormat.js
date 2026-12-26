import { encode, unpackr } from './utils/messagePack.js'
import { normalizeJSON } from '../src/ts/storage/normalizeJSON.ts'

function encodeSnapshot(database) {
  const { characters = [], ...root } = normalizeJSON(database)
  return encode({ v: 1, root, characters })
}

function decodeSnapshotRecord(value) {
  const snapshot = unpackr.decode(value)
  if (
    snapshot?.v !== 1 ||
    !snapshot.root ||
    typeof snapshot.root !== 'object' ||
    Array.isArray(snapshot.root) ||
    !Array.isArray(snapshot.characters)
  ) {
    throw new Error('Unsupported internal snapshot format')
  }
  return snapshot
}

function captureSnapshot(store) {
  const { characters, ...root } = store.exportProjection()
  return { v: 1, root, characters, bookmarks: store.bookmarkStore.catalog() }
}

export { encodeSnapshot, decodeSnapshotRecord, encode as encodeSnapshotRecord, captureSnapshot }
