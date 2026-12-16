export const POSTPROCESS_STEPS = ['output.transform', 'trigger.output', 'postprocess'];
export const CHAT_SNAPSHOT_STEPS = [...POSTPROCESS_STEPS, 'message.materialize'];
export const UI_EFFECTS_ACTION = 'postprocess.ui-effects';

export function mergeStageMutations(mutations, patch, recipe) {
    for (const scope of ['character', 'database']) {
        const fields = patch?.[scope];
        if (!fields || typeof fields !== 'object') continue;
        mutations[scope] = { ...mutations[scope], ...fields };
        if (recipe) Object.assign(recipe[scope], structuredClone(fields));
    }
}
