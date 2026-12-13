export const POSTPROCESS_STEPS = ['output.transform', 'trigger.output', 'postprocess'];
export const CHAT_SNAPSHOT_STEPS = [...POSTPROCESS_STEPS, 'message.materialize'];
export const UI_EFFECTS_ACTION = 'postprocess.ui-effects';
