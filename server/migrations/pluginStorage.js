import { toBuffer, withTransaction } from '../sqlite.js';

export function migrateLegacyPluginStorage(db, writePluginStorage) {
    const sql = db.createTagStore();
    if (sql.get`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kv'`) {
        withTransaction(db, () => {
            const prefix = 'cache/plugin-storage/';
            const read = key => sql.get`SELECT value FROM kv WHERE key = ${key}`?.value;
            for (const { key } of sql.all`SELECT key FROM kv WHERE key GLOB ${`${prefix}*`}`) {
                const encodedKey = key.slice(prefix.length, -'.json'.length);
                const decodedKey = Buffer.from(encodedKey, 'base64url').toString('utf-8');
                if (!key.endsWith('.json') || Buffer.from(decodedKey).toString('base64url') !== encodedKey) continue;
                const metadataKey = `cache/plugin-storage-meta/${encodedKey}.json`;
                let owner;
                try {
                    owner = JSON.parse(toBuffer(read(metadataKey))?.toString('utf-8') ?? '{}').plugin;
                } catch {}
                writePluginStorage('localForage', decodedKey, read(key),
                    typeof owner === 'string' ? owner : undefined, { ifAbsent: true });
                sql.run`DELETE FROM kv WHERE key IN (${key}, ${metadataKey})`;
            }
        });
    }
}
