import { removeRuntimeCharacterFields } from '../persistenceShape.js';

/** Apply generation-owned metadata to the same database image as input commit. */
export function applyGenerationInputMetadata(database, characterId, now = Date.now()) {
    const character = database?.characters?.find(item => item?.chaId === characterId);
    if (!character) return undefined;

    const currentMessages = Number(database?.statics?.messages);
    database.statics = {
        ...(database.statics && typeof database.statics === 'object' ? database.statics : {}),
        messages: Number.isSafeInteger(currentMessages) && currentMessages >= 0
            ? currentMessages + 1
            : 1,
        imports: Number.isSafeInteger(Number(database?.statics?.imports))
            ? Number(database.statics.imports)
            : 0,
    };
    character.lastInteraction = now;
    removeRuntimeCharacterFields(character);

    return {
        messages: database.statics.messages,
        lastInteraction: now,
    };
}
