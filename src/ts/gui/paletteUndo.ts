import { language } from 'src/lang'
import { DBState } from '../stores.svelte'
import { cloneChatValue } from '../storage/chatWorkingCopy'
import { recordPatchUndo } from '../undo'
import { updateColorScheme, updateTextThemeAndCSS } from './colorscheme'

function readPalette() {
    const db = DBState.db
    return cloneChatValue({
        colorSchemeName: db.colorSchemeName,
        colorScheme: db.colorScheme,
        textTheme: db.textTheme,
        customTextTheme: db.customTextTheme,
    })
}

let pending: ReturnType<typeof readPalette> | null = null

// A picker drag emits many inputs; snapshot on the first and record on commit so one edit is one undo step.
export function beginPaletteEdit() {
    pending ??= readPalette()
}

export function commitPaletteEdit() {
    if (!pending) return
    const before = pending
    pending = null
    recordPatchUndo({
        before,
        after: readPalette(),
        read: readPalette,
        write: (restored) => {
            Object.assign(DBState.db, restored)
            updateColorScheme()
            updateTextThemeAndCSS()
        },
        message: language.paletteChanged,
    })
}

export function withPaletteUndo(change: () => void) {
    beginPaletteEdit()
    change()
    commitPaletteEdit()
}
