export type InputCommitMode = 'input' | 'debounce' | 'blur'

// Coalesce editor updates during typing pauses without making the UI feel delayed.
export const INPUT_COMMIT_DEBOUNCE_MS = 250
