import fs from 'node:fs'
import path from 'node:path'

// A restore swaps the inlay folder before its transaction commits; the commit removes this key.
export const INLAY_SWAP_KEY = 'restore/inlay-swap'

export const previousInlayDir = savePath => path.join(savePath, 'inlays_import_backup')

// Puts the previous folder back when a restore failed or the server died before committing.
export function rollBackInlaySwap({ savePath, inlayDir, kvGet, kvDel }) {
  if (!kvGet(INLAY_SWAP_KEY)) return
  const previous = previousInlayDir(savePath)
  if (fs.existsSync(previous)) {
    fs.rmSync(inlayDir, { recursive: true, force: true })
    fs.renameSync(previous, inlayDir)
  }
  kvDel(INLAY_SWAP_KEY)
}
