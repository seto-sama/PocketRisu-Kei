import { Packr, Unpackr } from 'msgpackr';
import { normalizeJSON } from './utils/json.js';

const packr = new Packr({ useRecords: false });
const unpackr = new Unpackr({ useRecords: false, int64AsType: 'number' });

function encodeSnapshot(database) {
    const { characters = [], ...root } = normalizeJSON(database);
    return packr.encode({ v: 1, root, characters });
}

function decodeSnapshot(value) {
    const snapshot = unpackr.decode(value);
    if (snapshot?.v !== 1 || !snapshot.root || typeof snapshot.root !== 'object'
        || Array.isArray(snapshot.root) || !Array.isArray(snapshot.characters)) {
        throw new Error('Unsupported internal snapshot format');
    }
    return { ...snapshot.root, characters: snapshot.characters };
}

export { encodeSnapshot, decodeSnapshot };
