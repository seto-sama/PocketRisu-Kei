import { toast } from 'svelte-sonner'
import { language } from 'src/lang'
import { notifyError, notifySuccess } from './alert.svelte'
import { applyDelta, createDelta, DeltaConflictError } from '../../shared/guardedDelta.mjs'
import { Undo2Icon } from '@lucide/svelte'

const history: (() => void | Promise<void>)[] = []
const toastId = 'action-undo'
let restoring = false

export function canUndo() {
  return !restoring && history.length > 0
}

// Touch devices have no undo hotkey, so the toast button must stay reachable a while.
const undoToastDuration = 10_000

function notifyUndo(message: string) {
  notifySuccess(message, {
    id: toastId,
    ...(history.length
      ? {
          action: { label: language.undoAction, icon: Undo2Icon, onClick: undoLastAction },
          duration: undoToastDuration,
        }
      : {}),
  })
}

export function clearUndoHistory() {
  history.length = 0
  toast.dismiss(toastId)
}

function forgetUndo(restore: () => void | Promise<void>) {
  const index = history.indexOf(restore)
  if (index < 0) return
  history.splice(index, 1)
}

export function recordUndo(restore: () => void | Promise<void>, message: string) {
  history.push(restore)
  if (history.length > 20) history.shift()
  notifyUndo(message)
  return () => {
    if (history.at(-1) === restore) toast.dismiss(toastId)
    forgetUndo(restore)
  }
}

export function recordPatchUndo<T>(options: {
  before: T
  after: T
  read: () => T | Promise<T>
  write: (value: T) => void | Promise<void>
  prepare?: () => void | Promise<void>
  message: string
}) {
  const changes = createDelta(options.after, options.before)
  if (!changes.length) return
  const { read, write, prepare } = options
  recordUndo(async () => {
    if (prepare) await prepare()
    let restored: T
    try {
      restored = applyDelta(await read(), changes)
    } catch (error) {
      if (error instanceof DeltaConflictError) throw new Error(language.undoConflict, { cause: error })
      throw error
    }
    await write(restored)
  }, options.message)
}

export async function undoLastAction(): Promise<boolean> {
  if (!canUndo()) return false
  const restore = history[history.length - 1]
  restoring = true
  try {
    await restore()
    forgetUndo(restore)
    notifyUndo(language.actionUndone)
    return true
  } catch (error) {
    notifyError(error)
    return false
  } finally {
    restoring = false
  }
}
