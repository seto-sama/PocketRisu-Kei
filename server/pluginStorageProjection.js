function installedV3Plugins(plugins) {
    return new Map((plugins ?? [])
        .filter(plugin => plugin?.version === '3.0' && typeof plugin.name === 'string')
        .map(plugin => [plugin.name, plugin]));
}

function classifiedPluginOwner(ownerMeta, key, knownV3Names) {
    const owner = ownerMeta?.[key]?.plugin;
    return typeof owner === 'string' && knownV3Names.has(owner) ? owner : null;
}

function pluginStorageExclusion(database, requestOptions = {}) {
    const names = requestOptions.excludedPluginNames ?? [];
    if (!requestOptions.excludeAllPluginStorage
        && !requestOptions.excludeUnclassifiedPluginStorage && names.length === 0) {
        return null;
    }
    return {
        all: requestOptions.excludeAllPluginStorage === true,
        unclassified: requestOptions.excludeUnclassifiedPluginStorage === true,
        names: new Set(names),
        knownV3Names: installedV3Plugins(database?.plugins),
    };
}

function pluginStorageKeyIsExcluded(database, key, exclusion) {
    if (exclusion.all) return true;
    const owner = classifiedPluginOwner(database?.pluginStorageMeta, key, exclusion.knownV3Names);
    if (owner === null) return exclusion.unclassified;
    return exclusion.names.has(owner);
}

const PLUGIN_STORAGE_FIELDS = ['pluginCustomStorage', 'pluginStorageMeta'];

function filterPluginStorage(database, requestOptions = {}) {
    const exclusion = pluginStorageExclusion(database, requestOptions);
    if (!exclusion) return database;
    const filtered = { ...database };
    for (const field of PLUGIN_STORAGE_FIELDS) {
        filtered[field] = Object.fromEntries(Object.entries(database?.[field] ?? {})
            .filter(([key]) => !pluginStorageKeyIsExcluded(database, key, exclusion)));
    }
    return filtered;
}

function restoreExcludedPluginStorage(incoming, canonical, requestOptions = {}) {
    const exclusion = pluginStorageExclusion(canonical, requestOptions);
    if (!exclusion) return incoming;
    const restored = { ...incoming };
    for (const field of PLUGIN_STORAGE_FIELDS) {
        restored[field] = {
            ...(incoming?.[field] ?? {}),
            ...Object.fromEntries(Object.entries(canonical?.[field] ?? {})
                .filter(([key]) => pluginStorageKeyIsExcluded(canonical, key, exclusion))),
        };
    }
    return restored;
}

export {
    filterPluginStorage,
    restoreExcludedPluginStorage,
    classifiedPluginOwner,
    installedV3Plugins,
};
