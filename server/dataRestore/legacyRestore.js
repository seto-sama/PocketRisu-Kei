import zlib from 'node:zlib';
import { RESERVED_KEYS, resolveUpstreamPluginStorage } from './upstreamPluginStorage.js';

const COLD_STORAGE_HEADER = '\uEF01COLDSTORAGE\uEF01';

function createLegacyRestoreService({
    kvGet,
    logger,
}) {
    function isInvalidPathSegment(name) {
        return (
            !name ||
            name.includes('\0') ||
            name.includes('\\') ||
            name.startsWith('/') ||
            name.includes('../') ||
            name.includes('/..') ||
            name === '.' ||
            name === '..'
        );
    }

    function normalizeColdStorageStorageKey(nameOrKey) {
        let key = String(nameOrKey || '');
        if (key.startsWith('coldstorage/')) key = key.slice('coldstorage/'.length);
        else if (key.startsWith('coldstorage_')) key = key.slice('coldstorage_'.length);
        if (key.endsWith('.json')) key = key.slice(0, -'.json'.length);
        if (!key || key.includes('/') || isInvalidPathSegment(key)) {
            throw new Error(`Invalid cold storage entry name: ${nameOrKey}`);
        }
        return `coldstorage/${key}`;
    }

    function parseColdStorageJsonBuffer(buffer, sourceLabel, options = {}) {
        const { allowPlainJson = false } = options;
        try {
            const decompressed = zlib.gunzipSync(buffer);
            return { coldData: JSON.parse(decompressed.toString('utf-8')) };
        } catch (gzipError) {
            if (!allowPlainJson) throw gzipError;
            try {
                return { coldData: JSON.parse(buffer.toString('utf-8')) };
            } catch (jsonError) {
                throw new Error(
                    `[ColdStorage] failed to parse ${sourceLabel}: ` +
                    `gzip=${gzipError.message}; json=${jsonError.message}`,
                );
            }
        }
    }

    function encodeColdStorageCanonicalBuffer(coldData) {
        return Buffer.from(zlib.gzipSync(Buffer.from(JSON.stringify(coldData), 'utf-8')));
    }

    function normalizeColdStorageBackupBuffer(buffer, sourceLabel) {
        try {
            const { coldData } = parseColdStorageJsonBuffer(buffer, sourceLabel, {
                allowPlainJson: true,
            });
            return encodeColdStorageCanonicalBuffer(coldData);
        } catch (error) {
            // Keep unreadable bytes so the referencing domain can report them on restore.
            logger.warn?.(
                `[ColdStorage] unreadable backup entry ${sourceLabel}:`,
                error.message,
            );
            return Buffer.from(buffer);
        }
    }

    function readColdStorageJsonEntry(nameOrKey, getValue = kvGet) {
        const canonicalKey = normalizeColdStorageStorageKey(nameOrKey);
        const legacyBackupKey = `${canonicalKey}.json`;
        let storageKey = canonicalKey;
        let value = getValue(canonicalKey);
        if (!value) {
            storageKey = legacyBackupKey;
            value = getValue(legacyBackupKey);
        }
        if (!value) return null;
        return parseColdStorageJsonBuffer(value, storageKey, {
            allowPlainJson: storageKey !== canonicalKey,
        });
    }

    function restoreColdStorageCharacter(character, readEntry) {
        if (!character?.coldstorage) return true;
        const key = character.coldstorage;
        const entry = readEntry(key);
        if (!entry) {
            logger.error(`[ColdStorage] character data not found for key: ${key}`);
            return false;
        }
        try {
            if (!entry.coldData?.character) {
                logger.error(`[ColdStorage] unexpected character cold data format for key: ${key}`);
                return false;
            }
            Object.assign(character, entry.coldData.character);
            delete character.coldstorage;
            delete character.coldStoragedChats;
            return true;
        } catch (error) {
            logger.error(`[ColdStorage] character restore failed for key ${key}:`, error.message);
            return false;
        }
    }

    function promoteFailedColdStorageStub(char) {
        const coldKey = char.coldstorage;
        const defaults = {
            firstMessage: '', desc: '', notes: '', chatFolders: [],
            bias: [], globalLore: [],
            sdData: [
                ['always', 'solo, 1girl'], ['negative', ''],
                ["|character's appearance", ''], ['current situation', ''],
                ["$character's pose", ''], ["$character's emotion", ''],
                ['current location', ''],
            ],
            utilityBot: false, customscript: [], exampleMessage: '',
            creatorNotes: '', systemPrompt: '', postHistoryInstructions: '',
            alternateGreetings: [], tags: [], creator: '', characterVersion: '',
            personality: '', scenario: '', firstMsgIndex: -1,
            replaceGlobalNote: '', additionalText: '',
            triggerscript: [
                {
                    comment: '', type: 'manual', conditions: [],
                    effect: [{ type: 'v2Header', code: '', indent: 0 }],
                },
                { comment: 'New Event', type: 'manual', conditions: [], effect: [] },
            ],
        };
        for (const [key, value] of Object.entries(defaults)) {
            if (char[key] === undefined || char[key] === null) char[key] = value;
        }
        char.firstMsgIndex = -1;
        if (!Array.isArray(char.chats) || char.chats.length === 0) {
            char.chats = [{ message: [], note: '', name: 'Chat 1', localLore: [] }];
        }
        char.desc =
            `[Cold storage restore failed. Original key: ${coldKey}]\n\n${char.desc || ''}`.trim();
        delete char.coldstorage;
        delete char.coldStoragedChats;
    }

    function restoreColdStorageCharactersInDb(dbObj, readEntry) {
        const result = { failed: 0 };
        if (!Array.isArray(dbObj?.characters)) return result;
        for (let i = 0; i < dbObj.characters.length; i++) {
            const char = dbObj.characters[i];
            if (!char?.coldstorage) continue;
            if (!restoreColdStorageCharacter(char, readEntry)) {
                result.failed++;
                promoteFailedColdStorageStub(char);
            }
        }
        return result;
    }

    function restoreColdPluginStorageInDb(dbObj, readEntry) {
        const result = { failed: 0 };
        const storage = dbObj?.pluginCustomStorage;
        if (!storage || typeof storage !== 'object' || Array.isArray(storage)
            || !RESERVED_KEYS.some(key => Object.prototype.hasOwnProperty.call(storage, key))) {
            return result;
        }
        const resolved = resolveUpstreamPluginStorage(storage, id => readEntry(id)?.coldData);
        for (const key of RESERVED_KEYS) delete storage[key];
        for (const [key, value] of resolved.values) {
            Object.defineProperty(storage, key, {
                configurable: true,
                enumerable: true,
                writable: true,
                value,
            });
        }
        result.failed = resolved.failures.length;
        for (const { key, reason } of resolved.failures) {
            logger.error(`[ColdStorage] plugin storage key "${key}" could not be restored: ${reason}`);
        }
        return result;
    }

    const isColdChat = chat => typeof chat?.message?.[0]?.data === 'string'
        && chat.message[0].data.startsWith(COLD_STORAGE_HEADER);

    function hasColdStorage(dbObj) {
        const storage = dbObj?.pluginCustomStorage;
        if (storage && typeof storage === 'object'
            && RESERVED_KEYS.some(key => Object.prototype.hasOwnProperty.call(storage, key))) return true;
        return (Array.isArray(dbObj?.characters) ? dbObj.characters : []).some(character => character?.coldstorage
            || (Array.isArray(character?.chats) && character.chats.some(isColdChat)));
    }

    // Imports abort on an unrecoverable chat; startup cleanup keeps the chat with an empty body.
    function restoreColdStorageInDb(dbObj, { getStagedValue, discardFailedChats = false } = {}) {
        const readEntry = key => readColdStorageJsonEntry(key, getStagedValue ?? kvGet);
        const pluginStorage = restoreColdPluginStorageInDb(dbObj, readEntry);
        const characters = restoreColdStorageCharactersInDb(dbObj, readEntry);
        const chats = { failed: 0 };
        for (const character of Array.isArray(dbObj?.characters) ? dbObj.characters : []) {
            for (const chat of Array.isArray(character?.chats) ? character.chats : []) {
                if (restoreColdStorageChat(chat, readEntry)) continue;
                const label = `${character?.chaId ?? 'unknown'}/${chat?.id ?? 'unknown'}`;
                if (!discardFailedChats) throw new Error(`Cold storage chat restore failed for ${label}`);
                logger.error(`[ColdStorage] emptied unrecoverable chat ${label}`);
                chat.message = [];
                chats.failed++;
            }
        }
        return { pluginStorage, characters, chats };
    }

    function restoreColdStorageChat(chat, readEntry) {
        if (!isColdChat(chat)) return true;
        const key = chat.message[0].data.slice(COLD_STORAGE_HEADER.length);
        try {
            const entry = readEntry(key);
            if (!entry) {
                logger.error(`[ColdStorage] data not found for key: ${key}`);
                return false;
            }
            const coldData = entry.coldData;
            if (Array.isArray(coldData)) {
                chat.message = coldData;
            } else if (coldData?.message) {
                chat.message = coldData.message;
                if (coldData.hypaV3Data) chat.hypaV3Data = coldData.hypaV3Data;
                if (coldData.scriptstate) chat.scriptstate = coldData.scriptstate;
                if (coldData.localLore) chat.localLore = coldData.localLore;
            }
            chat.lastDate = Date.now();
            return true;
        } catch (error) {
            logger.error(`[ColdStorage] restore failed for key ${key}:`, error.message);
            return false;
        }
    }

    return {
        normalizeColdStorageStorageKey,
        normalizeColdStorageBackupBuffer,
        hasColdStorage,
        restoreColdStorageInDb,
    };
}

export {
    createLegacyRestoreService,
};
