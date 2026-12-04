import { Buffer } from 'buffer'
import { sha256Hex } from "src/ts/hash";
import { forageStorage } from "./autoStorage";
import type { KeyPage, KeyPageOptions, KeySearch } from "./nodeStorage";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

let initPromise: Promise<void> | null = null;

async function ensureStorageReady() {
    if (!initPromise) {
        initPromise = forageStorage.Init();
    }
    await initPromise;
}

function encodeKeyComponent(value: string) {
    return Buffer.from(value, "utf-8")
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/g, "");
}

async function readPersistentBytes(storageKey: string): Promise<Uint8Array | null> {
    await ensureStorageReady();
    return await forageStorage.getItem(storageKey) ?? null;
}

async function writePersistentBytes(storageKey: string, value: Uint8Array): Promise<void> {
    await ensureStorageReady();
    await forageStorage.setItem(storageKey, value);
}

export async function readPersistentJson<T>(storageKey: string): Promise<T | null> {
    const data = await readPersistentBytes(storageKey);
    if (!data) {
        return null;
    }
    return JSON.parse(decoder.decode(data)) as T;
}

export async function readPersistentJsonBatch<T>(storageKeys: string[]): Promise<Map<string, T>> {
    await ensureStorageReady();
    if (storageKeys.length === 0) return new Map();

    const entries = await forageStorage.getItems(storageKeys);
    const values = new Map<string, T>();
    for (const entry of entries) {
        try {
            values.set(entry.key, JSON.parse(decoder.decode(entry.value)) as T);
        }
        catch {
            // Match readPersistentJson: a malformed cache entry is unusable.
        }
    }
    return values;
}

export async function writePersistentJson<T>(storageKey: string, value: T): Promise<void> {
    await writePersistentBytes(storageKey, encoder.encode(JSON.stringify(value)));
}

export async function removePersistentKey(storageKey: string): Promise<void> {
    await ensureStorageReady();
    await forageStorage.removeItem(storageKey);
}

export async function listPersistentKeys(
    prefix = "",
    options?: Omit<KeyPageOptions, 'withBytes'>,
): Promise<string[]> {
    await ensureStorageReady();
    return await forageStorage.keys(prefix, options);
}

export async function listPersistentKeyPage(
    prefix = "",
    options?: KeyPageOptions,
): Promise<KeyPage> {
    await ensureStorageReady();
    return await forageStorage.keyPage(prefix, options);
}

export async function* readPersistentJsonBatches<T>(
    prefix: string,
    options?: { search?: KeySearch },
): AsyncGenerator<{ keys: string[]; values: Map<string, T>; read: number; total: number }> {
    const storageKeys = await listPersistentKeys(prefix, { search: options?.search });
    for (let offset = 0; offset < storageKeys.length; offset += 200) {
        const keys = storageKeys.slice(offset, offset + 200);
        const values = await readPersistentJsonBatch<T>(keys);
        yield { keys, values, read: offset + keys.length, total: storageKeys.length };
    }
}

export async function clearPersistentPrefix(prefix: string): Promise<void> {
    const keys = await listPersistentKeys(prefix);
    const results = await Promise.allSettled(keys.map((key) => removePersistentKey(key)));
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
}

export async function makeHashedStorageKey(prefix: string, rawKey: string): Promise<string> {
    const hash = await sha256Hex(encoder.encode(rawKey));
    return `${prefix}${hash}.json`;
}

export function makeEncodedStorageKey(prefix: string, rawKey: string): string {
    return `${prefix}${encodeKeyComponent(rawKey)}.json`;
}
