// V1 code-mode triggers (`triggercode`) were retired upstream in 2024 and never run, so stored copies are dropped.
const isTriggerCode = effect => effect?.type === 'triggercode'
const hasCode = trigger => Array.isArray(trigger?.effect) && trigger.effect.some(isTriggerCode)

export function removeTriggerCode(triggers, owner) {
    const removed = []
    if (!Array.isArray(triggers) || !triggers.some(hasCode)) return { triggers, removed }
    const kept = triggers.filter(trigger => {
        if (!hasCode(trigger)) return true
        for (const effect of trigger.effect.filter(isTriggerCode)) {
            removed.push({ owner, code: typeof effect.code === 'string' ? effect.code : '' })
        }
        return false
    })
    // Client logs merge identical messages, so each removed code needs its own label.
    if (removed.length > 1) removed.forEach((entry, index) => { entry.owner = `${owner} #${index + 1}` })
    return { triggers: kept, removed }
}

export function hasDatabaseTriggerCode(database) {
    return (database?.characters ?? []).some(character => character?.triggerscript?.some?.(hasCode))
        || (database?.modules ?? []).some(module => module?.trigger?.some?.(hasCode))
}

export function removeDatabaseTriggerCode(database) {
    const removed = []
    for (const character of database?.characters ?? []) {
        const result = removeTriggerCode(character?.triggerscript, `character "${character?.name || character?.chaId}"`)
        if (!result.removed.length) continue
        character.triggerscript = result.triggers
        removed.push(...result.removed)
    }
    for (const module of database?.modules ?? []) {
        const result = removeTriggerCode(module?.trigger, `module "${module?.name || module?.id}"`)
        if (!result.removed.length) continue
        module.trigger = result.triggers
        removed.push(...result.removed)
    }
    return removed
}

// System log descriptions are truncated at 10 KiB, so long code is split into numbered entries.
const LOG_CHUNK_BYTES = 8 * 1024

export function triggerCodeLogEntries({ owner, code }) {
    const encoder = new TextEncoder()
    const chunks = ['']
    let bytes = 0
    for (const char of code) {
        const size = encoder.encode(char).length
        if (bytes + size > LOG_CHUNK_BYTES) {
            chunks.push('')
            bytes = 0
        }
        chunks[chunks.length - 1] += char
        bytes += size
    }
    const part = index => chunks.length > 1 ? ` (${index + 1}/${chunks.length})` : ''
    return chunks.map((description, index) => ({
        message: `Removed retired V1 code trigger from ${owner}${part(index)}`,
        description,
    }))
}
