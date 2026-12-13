import { cacheBatches, hashedStorageKey } from '../../../shared/cacheStorage.mjs'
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

export async function readPersistentJson<T>(storageKey: string): Promise<T | null> {
    await ensureStorageReady();
    const data = await forageStorage.getItem(storageKey);
    if (!data) return null;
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
            // One malformed entry must not fail the whole batch.
        }
    }
    return values;
}

export async function writePersistentJson<T>(storageKey: string, value: T): Promise<void> {
    await ensureStorageReady();
    await forageStorage.setItem(storageKey, encoder.encode(JSON.stringify(value)));
}

export async function writePersistentJsonBatch<T>(entries: { key: string, value: T }[]) {
    await ensureStorageReady();
    await forageStorage.realStorage.mutateCacheBatch({
        entries: entries.map(({ key, value }) => ({ key, value: encoder.encode(JSON.stringify(value)) })),
    });
}

export async function removePersistentKeys<T>(
    items: T[], keyOf: (item: T) => string, onRemoved?: (batch: T[], processed: number) => void,
) {
    await ensureStorageReady();
    for (const { batch, processed } of cacheBatches(items)) {
        await forageStorage.realStorage.mutateCacheBatch({ remove: batch.map(keyOf) });
        onRemoved?.(batch, processed);
    }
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

export async function listPersistentKeySizes(prefix: string): Promise<Map<string, number>> {
    const { keys, sizes } = await listPersistentKeyPage(prefix, { withBytes: true });
    if (!sizes || sizes.length !== keys.length || sizes.some(size => !Number.isSafeInteger(size) || size < 0)) {
        throw new Error('Missing or invalid storage entry sizes');
    }
    return new Map(keys.map((key, index) => [key, sizes[index]]));
}

export async function* readPersistentJsonBatches<T>(
    source: string | string[],
    options?: { search?: KeySearch },
): AsyncGenerator<{ keys: string[]; values: Map<string, T>; read: number; total: number }> {
    const storageKeys = Array.isArray(source) ? source : await listPersistentKeys(source, { search: options?.search });
    for (const { batch: keys, processed } of cacheBatches(storageKeys)) {
        const values = await readPersistentJsonBatch<T>(keys);
        yield { keys, values, read: processed, total: storageKeys.length };
    }
}

export async function makeHashedStorageKey(prefix: string, rawKey: string): Promise<string> {
    const hash = await sha256Hex(encoder.encode(rawKey));
    return hashedStorageKey(prefix, hash);
}

export function makeEncodedStorageKey(prefix: string, rawKey: string): string {
    return `${prefix}${encodeKeyComponent(rawKey)}.json`;
}
