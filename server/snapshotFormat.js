import { Packr, Unpackr } from 'msgpackr';
import { normalizeJSON } from './utils/json.js';

const packr = new Packr({ useRecords: false });
const unpackr = new Unpackr({ useRecords: false, int64AsType: 'number' });

function encodeSnapshot(database) {
    const { characters = [], ...root } = normalizeJSON(database);
    return packr.encode({ v: 1, root, characters });
}

function decodeSnapshotRecord(value) {
    const snapshot = unpackr.decode(value);
    if (snapshot?.v !== 1 || !snapshot.root || typeof snapshot.root !== 'object'
        || Array.isArray(snapshot.root) || !Array.isArray(snapshot.characters)) {
        throw new Error('Unsupported internal snapshot format');
    }
    return snapshot;
}

function encodeSnapshotRecord(record) {
    return packr.encode(record);
}

function captureSnapshot(store, bookmarkStore) {
    const root = {};
    const characters = [];
    for (const { target, value } of store.iterateEntities()) {
        if (target.kind === 'settings') Object.assign(root, value);
        else if (target.kind === 'collection') root[target.field] = value;
        else if (target.kind === 'plugin-storage') root.pluginCustomStorage = value;
        else if (target.kind === 'character') characters.push({
            ...value, chats: value.chats.map(chat => store.getChatState(target.id, chat.id).chat),
        });
    }
    return { v: 1, root, characters, bookmarks: bookmarkStore.catalog() };
}

export { encodeSnapshot, decodeSnapshotRecord, encodeSnapshotRecord, captureSnapshot };
