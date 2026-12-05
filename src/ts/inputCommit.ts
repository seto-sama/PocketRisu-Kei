export type InputCommitMode = 'input' | 'debounce' | 'blur'

// Coalesce editor updates during typing pauses without making the UI feel delayed.
export const INPUT_COMMIT_DEBOUNCE_MS = 250

export function resolveInputCommitMode(
    mode: InputCommitMode | undefined,
    legacyOptimized?: boolean,
): InputCommitMode {
    if (mode) return mode
    if (legacyOptimized === undefined) return 'input'
    return legacyOptimized ? 'debounce' : 'input'
}
