// RisuAI file exchange adapter; runtime storage and transport use native formats.
import { Packr, Unpackr, decode } from 'msgpackr';
import { createGzip, gunzip, inflate, inflateRaw } from 'node:zlib';
import { promisify } from 'node:util';
import { createEntityId, ensureDatabasePresetIds } from '../../shared/entityIds.mjs';
import { apiErrorMessage, codes } from './apiErrors.js';

// Decode warnings load the logger only when needed.
async function log(level, ...args) {
    const { logger } = await import('../logs/logs.js');
    logger[level](...args);
}

const magicHeader = new Uint8Array([0, 82, 73, 83, 85, 83, 65, 86, 69, 0, 7]);
const magicCompressedHeader = new Uint8Array([0, 82, 73, 83, 85, 83, 65, 86, 69, 0, 8]);
const magicStreamCompressedHeader = new Uint8Array([0, 82, 73, 83, 85, 83, 65, 86, 69, 0, 9]);
const magicRisuSaveHeader = new TextEncoder().encode("RISUSAVE\0");

// Save type values must match the client-side RisuSaveType.
// Remote blocks point to source-device files and are fatal; unsupported KV blocks are skipped and reported.
const RisuSaveType = {
    CONFIG: 0,
    ROOT: 1,
    CHARACTER_WITH_CHAT: 2,
    CHAT: 3,
    BOTPRESET: 4,
    MODULES: 5,
    UNSUPPORTED_REMOTE: 6,
    CHARACTER_WITHOUT_CHAT: 7,
    ROOT_COMPONENT: 8,
    PLUGINS: 9,
    LOADOUTS: 10,
    PLUGIN_STORAGE: 11,
    UNSUPPORTED_KV: 12,
};

const packr = new Packr({
    useRecords: false
});

const unpackr = new Unpackr({
    int64AsType: 'number',
    useRecords: false
});

const gunzipAsync = promisify(gunzip);
const inflateAsync = promisify(inflate);
const inflateRawAsync = promisify(inflateRaw);

async function decompressBuffer(input) {
    const isGzip = input[0] === 0x1f && input[1] === 0x8b && input[2] === 0x08;
    const isZlib = input.length >= 2
        && (input[0] & 0x0f) === 8 && (input[0] >> 4) <= 7
        && ((input[0] << 8) | input[1]) % 31 === 0;
    const decompress = isGzip ? gunzipAsync : isZlib ? inflateAsync : inflateRawAsync;
    return decompress(input);
}

/**
 * @param {Uint8Array} data
 * @returns {string|false}
 */
function checkHeader(data) {
    let header = 'raw';

    if (data.length < magicHeader.length) {
        return false;
    }

    for (let i = 0; i < magicHeader.length; i++) {
        if (data[i] !== magicHeader[i]) {
            header = 'none';
            break;
        }
    }

    if (header === 'none') {
        header = 'compressed';
        for (let i = 0; i < magicCompressedHeader.length; i++) {
            if (data[i] !== magicCompressedHeader[i]) {
                header = 'none';
                break;
            }
        }
    }

    if (header === 'none') {
        header = 'stream';
        for (let i = 0; i < magicStreamCompressedHeader.length; i++) {
            if (data[i] !== magicStreamCompressedHeader[i]) {
                header = 'none';
                break;
            }
        }
    }

    if (header === 'none') {
        header = 'risusave';
        for (let i = 0; i < magicRisuSaveHeader.length; i++) {
            if (data[i] !== magicRisuSaveHeader[i]) {
                header = 'none';
                break;
            }
        }
    }

    return header;
}

// CHAT blocks can precede their owner. Only the payload identifies the chat.
function attachSplitChats(characters, records) {
    const byOwner = Map.groupBy(records, row => row.chaId);
    const owners = new Set(characters.map(character => character?.chaId));
    for (const chaId of byOwner.keys()) {
        if (!owners.has(chaId)) {
            characters.push({
                chaId, type: 'character', name: 'Recovered chats', desc: 'Original character ID: ' + chaId,
                image: '', firstMessage: '', chatPage: 0, chats: [],
            });
        }
    }

    const attached = new Set();
    const seenOwners = new Set();
    for (const character of characters) {
        const marker = character?.chats;
        const split = marker?.__risuSplitChats === 1;
        const rows = byOwner.get(character?.chaId) ?? [];
        if (!split && !rows.length) continue;

        const chats = Array.isArray(marker) ? marker : [];
        if (split && Array.isArray(marker.ids)) {
            // Pop in file order, including repeated IDs. Duplicate owners need independent copies.
            const byId = Map.groupBy(rows.toReversed(), row => row.chatId);
            for (const id of marker.ids) {
                if (typeof id !== 'string') continue;
                const row = byId.get(id)?.pop();
                if (row) {
                    chats.push(attached.has(row) ? structuredClone(row.chat) : row.chat);
                    attached.add(row);
                } else {
                    chats.push({
                        id, name: 'Chat (failed to load)', note: '', localLore: [],
                        message: [{ role: 'char', data: '[Chat data could not be loaded. Try restoring another backup.]' }],
                    });
                }
            }
        }
        for (const row of rows) {
            if (!attached.has(row)) chats.push(row.chat);
            attached.add(row);
        }
        // Kei rejects duplicate IDs on import. Keep the first identity and preserve every body.
        if (seenOwners.has(character.chaId)) character.chaId = createEntityId();
        seenOwners.add(character.chaId);
        const ids = new Set();
        for (const chat of chats) {
            if (!chat?.id) continue;
            if (ids.has(chat.id)) chat.id = createEntityId();
            ids.add(chat.id);
        }
        character.chats = chats;
        const page = character.chatPage;
        if (!Number.isInteger(page) || page < 0 || page >= chats.length) character.chatPage = 0;
    }
}

class RisuSaveDecoder {
    constructor({ skippedBlocks = [] } = {}) {
        this.blocks = [];
        this.skippedBlocks = skippedBlocks;
    }

    async decode(data) {
        let offset = magicRisuSaveHeader.length;
        let db = {};
        const chatRecords = [];

        while (offset < data.length) {
            const type = data[offset];
            let name;
            try {
                const compression = data[offset + 1] === 1;
                offset += 2;

                const nameLength = data[offset];
                offset += 1;
                name = new TextDecoder().decode(data.subarray(offset, offset + nameLength));
                offset += nameLength;

                const newArrayBuf = new ArrayBuffer(4);
                const lengthSubUint8Buf = data.slice(offset, offset + 4);
                new Uint8Array(newArrayBuf).set(lengthSubUint8Buf);
                const length = new Uint32Array(newArrayBuf)[0];
                offset += 4;

                let blockData = data.subarray(offset, offset + length);
                offset += length;

                // Skipped before decompression so a corrupt payload is still reported.
                if (type === RisuSaveType.UNSUPPORTED_KV) {
                    await log('debug', `[RisuSaveDecoder] Skipping unsupported SaveKV block ${name}`);
                    this.skippedBlocks.push(name);
                    continue;
                }

                if (compression) {
                    blockData = await gunzipAsync(blockData);
                }

                this.blocks.push({
                    name,
                    type,
                    compression,
                    content: new TextDecoder().decode(blockData)
                });
            } catch (error) {
                if (type === RisuSaveType.CHAT && name !== undefined) this.skippedBlocks.push(name);
                continue;
            }
        }

        if (this.blocks.some(block => block.type === RisuSaveType.UNSUPPORTED_REMOTE)) {
            const error = new Error(apiErrorMessage(codes.UNSUPPORTED_REMOTE_SAVE));
            error.code = codes.UNSUPPORTED_REMOTE_SAVE;
            throw error;
        }

        for (let i = 0; i < this.blocks.length; i++) {
            const key = i;
            try {
                switch (this.blocks[key].type) {
                    case RisuSaveType.ROOT: {
                        const rootData = JSON.parse(this.blocks[key].content);
                        for (const rootKey in rootData) {
                            if (!db[rootKey] && !rootKey.startsWith('__')) {
                                db[rootKey] = rootData[rootKey];
                            }
                        }
                        break;
                    }
                    case RisuSaveType.CHAT: {
                        const row = JSON.parse(this.blocks[key].content);
                        if (typeof row?.chaId !== 'string' || typeof row.chatId !== 'string' ||
                            !row.chat || typeof row.chat !== 'object' || Array.isArray(row.chat)) {
                            throw new TypeError('Invalid CHAT block');
                        }
                        row.chat.id ??= row.chatId;
                        chatRecords.push(row);
                        break;
                    }
                    case RisuSaveType.CHARACTER_WITH_CHAT:
                    case RisuSaveType.CHARACTER_WITHOUT_CHAT: {
                        db.characters ??= [];
                        const character = JSON.parse(this.blocks[key].content);
                        db.characters.push(character);
                        break;
                    }
                    case RisuSaveType.BOTPRESET: {
                        db.botPresets = JSON.parse(this.blocks[key].content);
                        break;
                    }
                    case RisuSaveType.MODULES: {
                        db.modules = JSON.parse(this.blocks[key].content);
                        break;
                    }
                    case RisuSaveType.PLUGINS: {
                        db.plugins = JSON.parse(this.blocks[key].content);
                        break;
                    }
                    case RisuSaveType.LOADOUTS: {
                        db.loadouts = JSON.parse(this.blocks[key].content);
                        break;
                    }
                    case RisuSaveType.PLUGIN_STORAGE: {
                        if (this.blocks[key].content) {
                            db.pluginCustomStorage = JSON.parse(this.blocks[key].content);
                        }
                        break;
                    }
                    case RisuSaveType.ROOT_COMPONENT: {
                        const componentData = JSON.parse(this.blocks[key].content);
                        db[componentData.key] = componentData.data;
                        break;
                    }
                    default: {
                    }
                }
            } catch (error) {
                await log('error', `[RisuSaveDecoder] Error processing block ${this.blocks[key].name}:`, error);
                if (this.blocks[key].type === RisuSaveType.CHAT) this.skippedBlocks.push(this.blocks[key].name);
                if (this.blocks[key].type === RisuSaveType.ROOT) {
                    throw new Error('Failed to decode root block, cannot proceed with decoding RisuSave data');
                }
            }
        }
        if(!Array.isArray(db.characters)){
            db.characters = [];
        }
        attachSplitChats(db.characters, chatRecords);
        if (!Array.isArray(db.botPresets) || db.botPresets.length === 0) {
            delete db.botPresets;
            db.botPresetsId = 0;
        }
        return db;
    }
}

/**
 * @param {Uint8Array} data
 * @param {{ skippedBlocks?: string[] }} [options]
 * @returns {Promise<Object>}
 */
async function decodeRisuSave(data, options = {}) {
    const result = await _decodeRisuSaveInternal(data, options);
    return ensureDatabasePresetIds(result);
}

async function _decodeRisuSaveInternal(data, options) {
    try {
        const header = checkHeader(data);
        switch (header) {
            case "compressed":
                data = data.slice(magicCompressedHeader.length);
                return decode(await decompressBuffer(data));
            case "raw":
                data = data.slice(magicHeader.length);
                return unpackr.decode(data);
            case "stream": {
                data = data.slice(magicStreamCompressedHeader.length);
                return unpackr.decode(await gunzipAsync(Buffer.from(data)));
            }
            case "risusave": {
                const decoder = new RisuSaveDecoder(options);
                return await decoder.decode(data);
            }
        }
        return unpackr.decode(data);
    } catch (error) {
        if (error?.code === codes.UNSUPPORTED_REMOTE_SAVE) throw error;
        await log('error', 'Error decoding RisuSave data:', error);
        try {
            const risuSaveHeader = new Uint8Array(Buffer.from("\u0000\u0000RISU", 'utf-8'));
            const realData = data.subarray(risuSaveHeader.length);
            const dec = unpackr.decode(realData);
            return dec;
        } catch (error) {
            const buf = await decompressBuffer(data);
            try {
                return JSON.parse(buf.toString('utf-8'));
            } catch (error) {
                return unpackr.decode(buf);
            }
        }
    }
}

async function encodeRisuSave(data, onProgress) {
    const input = packr.encode(data);
    const compressor = createGzip();
    let compressedBytes = magicCompressedHeader.length;
    let encoded;
    try {
        const [, chunks] = await Promise.all([
            (async () => {
                onProgress?.(0, input.length, compressedBytes);
                const chunkSize = 256 * 1024;
                for (let offset = 0; offset < input.length; offset += chunkSize) {
                    const end = Math.min(offset + chunkSize, input.length);
                    await new Promise((resolve, reject) => {
                        compressor.write(input.subarray(offset, end), (error) => error ? reject(error) : resolve());
                    });
                    if (end < input.length) onProgress?.(end, input.length, compressedBytes);
                }
                compressor.end();
            })(),
            Array.fromAsync(compressor, (chunk) => {
                compressedBytes += chunk.length;
                return chunk;
            }),
        ]);
        encoded = Buffer.concat([Buffer.from(magicCompressedHeader), ...chunks], compressedBytes);
        onProgress?.(input.length, input.length, compressedBytes);
    } finally {
        compressor.destroy();
    }
    return encoded;
}

export {
    decodeRisuSave,
    decompressBuffer,
    encodeRisuSave,
};
