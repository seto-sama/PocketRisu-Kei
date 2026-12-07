import { decode } from 'msgpackr';
import { decodeLocalPluginStorageValue } from '../shared/localPluginStorageValue.mjs';
import { entityToFields } from '../shared/entities.mjs';

const STORED_ASSET_PREFIX = 'assets/';
const ASSET_PATH_PATTERN = /assets(?:\/|\\+)[\w-]+\.\w+/g;

function assetBasename(value) {
    if (!value) return '';
    return String(value).replace(/\\/g, '/').split('/').pop();
}

function extractAssetReferences(value) {
    const references = [];
    const seen = new WeakSet();
    const visit = (entry) => {
        if (typeof entry === 'string') {
            for (const match of entry.matchAll(ASSET_PATH_PATTERN)) {
                references.push(match[0].replace(/\\+/g, '/'));
            }
            return;
        }
        if (!entry || typeof entry !== 'object') return;
        if ((typeof Blob === 'function' && entry instanceof Blob) ||
            entry instanceof ArrayBuffer || ArrayBuffer.isView(entry) ||
            (typeof SharedArrayBuffer === 'function' && entry instanceof SharedArrayBuffer)) return;
        if (seen.has(entry)) return;
        seen.add(entry);

        if (entry instanceof Map) {
            for (const [key, value] of entry) {
                visit(key);
                visit(value);
            }
        } else if (entry instanceof Set) {
            for (const value of entry) visit(value);
        } else {
            for (const [key, value] of Object.entries(entry)) {
                visit(key);
                visit(value);
            }
        }
    };
    visit(value);
    return references;
}

function collectDatabaseAssetBasenames(
    dbObj,
    { assetsOnly = false, includeModuleAssets = true } = {},
) {
    const references = new Set();
    const add = (value) => {
        if (assetsOnly) {
            const normalized = typeof value === 'string' ? value.replace(/\\/g, '/') : '';
            if (!normalized.startsWith(STORED_ASSET_PREFIX)) return;
        }
        const basename = assetBasename(value);
        if (basename) references.add(basename);
    };
    if (!dbObj) return references;

    add(dbObj.customBackground);
    add(dbObj.userIcon);
    add(dbObj.messageSound);
    add(dbObj.translateSound);
    if (Array.isArray(dbObj.customSounds)) {
        for (const sound of dbObj.customSounds) add(sound?.path);
    }
    if (Array.isArray(dbObj.imageReferencePresets)) {
        for (const preset of dbObj.imageReferencePresets) {
            if (!Array.isArray(preset?.preciseReferences)) continue;
            for (const reference of preset.preciseReferences) add(reference?.image);
        }
    }

    if (Array.isArray(dbObj.characters)) {
        for (const character of dbObj.characters) {
            if (!character) continue;
            add(character.image);
            if (Array.isArray(character.emotionImages)) for (const item of character.emotionImages) add(item?.[1]);
            if (Array.isArray(character.additionalAssets)) for (const item of character.additionalAssets) add(item?.[1]);
            if (character.vits?.files) for (const value of Object.values(character.vits.files)) add(value);
            if (Array.isArray(character.ccAssets)) for (const asset of character.ccAssets) add(asset?.uri);
            add(character.gptSoVitsConfig?.ref_audio_data?.assetId);
            add(character.trashFolder?.img);
            add(character.trashFolder?.imgFile);
        }
    }
    if (Array.isArray(dbObj.modules)) {
        for (const module of dbObj.modules) {
            if (includeModuleAssets && Array.isArray(module?.assets)) {
                for (const asset of module.assets) add(asset?.[1]);
            }
            add(module?.icon);
        }
    }
    if (Array.isArray(dbObj.personas)) {
        for (const persona of dbObj.personas) {
            add(persona?.icon);
            add(persona?.image);
            if (includeModuleAssets && Array.isArray(persona?.embeddedModule?.assets)) {
                for (const asset of persona.embeddedModule.assets) add(asset?.[1]);
            }
            add(persona?.embeddedModule?.icon);
        }
    }
    if (Array.isArray(dbObj.characterOrder)) {
        for (const item of dbObj.characterOrder) {
            if (!item || typeof item !== 'object') continue;
            add(item.img);
            add(item.imgFile);
        }
    }
    if (Array.isArray(dbObj.botPresets)) {
        for (const preset of dbObj.botPresets) add(preset?.image);
    }
    if (dbObj.pluginCustomStorage && typeof dbObj.pluginCustomStorage === 'object') {
        for (const value of Object.values(dbObj.pluginCustomStorage)) {
            for (const reference of extractAssetReferences(value)) add(reference);
        }
    }
    return references;
}

function collectStoredAssetBasenames(store, options = {}) {
    const references = new Set();
    for (const { target, value } of store.iterateEntities()) {
        for (const basename of collectDatabaseAssetBasenames(entityToFields(target, value), options)) references.add(basename);
    }
    return references;
}

function collectPersistentPluginAssetBasenames(entries) {
    const references = new Set();
    for (const entry of entries) {
        try {
            const value = entry.namespace === 'localForage'
                ? decodeLocalPluginStorageValue(entry.value)
                : decode(entry.value);
            for (const reference of extractAssetReferences(value)) {
                const basename = assetBasename(reference);
                if (basename) references.add(basename);
            }
        } catch { /* malformed plugin entry cannot provide a reliable reference */ }
    }
    return references;
}

function collectProtectedAssetBasenames(dbObj, pluginStorage) {
    const references = collectDatabaseAssetBasenames(dbObj);
    for (const basename of collectPersistentPluginAssetBasenames(pluginStorage)) references.add(basename);
    return references;
}

function findOrphanAssets(assetRows, protectedBasenames) {
    return assetRows.filter((asset) => !protectedBasenames.has(assetBasename(asset.key)));
}

export {
    STORED_ASSET_PREFIX,
    assetBasename,
    collectDatabaseAssetBasenames,
    collectStoredAssetBasenames,
    collectPersistentPluginAssetBasenames,
    collectProtectedAssetBasenames,
    findOrphanAssets,
};
