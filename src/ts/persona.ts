import { getDatabase } from './storage/database.svelte'
import { selectSingleImageFile, selectSingleImportFile } from './util'
import { alertConfirm, alertError, notifySuccess, notifyError } from './alert.svelte'
import { requestImmediateSave } from './storage/databaseSave.svelte'
import { saveAsset } from './storage/assets'
import { exportPresetFile } from './preset/export'
import { language } from 'src/lang'
import { reencodeImage } from './process/files/inlays'
import { buildPersonaPng, readPersonaPng, type PersonaCard } from './media/personaPng'
import { appendPresetItem, movePresetItem, removePresetItem, reorderPresetSubset } from './preset/collection'
import { createEntityId } from './id'
import { withPresetUndo } from './preset/undo'

export async function selectUserImg() {
  const selected = await selectSingleImageFile()
  if (!selected) return
  const img = selected.data
  const db = getDatabase()
  const imgp = await saveAsset(img)
  db.userIcon = imgp
  db.personas[db.selectedPersona] = {
    ...db.personas[db.selectedPersona],
    name: db.username,
    icon: db.userIcon,
    personaPrompt: db.personaPrompt,
    note: db.userNote,
    id: db.personas[db.selectedPersona].id ?? createEntityId(),
  }
}

export function saveUserPersona() {
  const db = getDatabase()
  db.personas[db.selectedPersona].name = db.username
  db.personas[db.selectedPersona].icon = db.userIcon
  db.personas[db.selectedPersona].personaPrompt = db.personaPrompt
  db.personas[db.selectedPersona].note = db.userNote
}

export function changeUserPersona(id: number, save: 'save' | 'noSave' = 'save') {
  if (save === 'save') saveUserPersona()
  const db = getDatabase()
  const pr = db.personas[id]
  db.personaPrompt = pr.personaPrompt
  db.username = pr.name
  db.userIcon = pr.icon
  db.userNote = pr.note
  db.selectedPersona = id
}

export function createUserPersona() {
  const db = getDatabase()
  const result = appendPresetItem(db.personas, {
    id: createEntityId(),
    name: language.newPersona,
    icon: '',
    personaPrompt: '',
    note: '',
    tagIds: undefined,
  })
  db.personas = result.items
  changeUserPersona(result.selectedIndex)
  void requestImmediateSave()
}

export function reorderUserPersonas(orderedIndexes: number[]) {
  const db = getDatabase()
  if (orderedIndexes.length !== db.personas.length) return
  const uniqueIndexes = new Set(orderedIndexes)
  if (
    uniqueIndexes.size !== db.personas.length ||
    orderedIndexes.some(index => !Number.isInteger(index) || index < 0 || index >= db.personas.length)
  ) {
    return
  }
  saveUserPersona()
  const orderedIds = orderedIndexes.map(index => db.personas[index].id)
  const result = reorderPresetSubset(db.personas, db.selectedPersona, orderedIds)
  if (!result.changed) return
  db.personas = result.items
  changeUserPersona(result.selectedIndex, 'noSave')
  void requestImmediateSave()
}

export function moveUserPersona(fromIndex: number, toIndex: number) {
  const db = getDatabase()
  saveUserPersona()
  const result = movePresetItem(db.personas, db.selectedPersona, fromIndex, toIndex)
  if (!result.changed) return
  db.personas = result.items
  changeUserPersona(result.selectedIndex, 'noSave')
  void requestImmediateSave()
}

export async function deleteUserPersona(index: number) {
  const db = getDatabase()
  const persona = db.personas[index]
  if (!persona || db.personas.length === 1) return false
  if (!(await alertConfirm(language.deleteConfirm(persona.name)))) return false
  saveUserPersona()
  const result = removePresetItem(db.personas, db.selectedPersona, index)
  if (!result.changed) return false
  withPresetUndo(['personas'], () => {
    db.personas = result.items
    changeUserPersona(result.selectedIndex, 'noSave')
  })
  return true
}
export async function exportUserPersona(personaIndex: number) {
  const db = getDatabase()
  if (db.selectedPersona === personaIndex) saveUserPersona()
  const persona = db.personas[personaIndex]
  if (!persona || !persona.name || !persona.personaPrompt) {
    notifyError(language.personaExportEmpty)
    return
  }
  const { name } = persona
  const img = await buildPersonaPng(persona)
  await exportPresetFile(`${name.replace(/[<>:"/\\|?*.,]/g, '')}_export.png`, img)
}

export async function importUserPersona() {
  try {
    const v = await selectSingleImportFile()
    if (!v) return
    let data: PersonaCard | undefined
    try {
      data = readPersonaPng(v.data)
    } catch {
      alertError(language.errors.noData)
      return
    }
    if (data === undefined) {
      alertError(language.unsupportedFileType)
      return
    }
    if (data?.name && data.personaPrompt) {
      const db = getDatabase()
      db.personas = appendPresetItem(db.personas, {
        name: data.name,
        icon: await saveAsset(await reencodeImage(v.data)),
        personaPrompt: data.personaPrompt,
        note: data.note,
        id: createEntityId(),
      }).items
      notifySuccess(language.successImport)
    } else {
      alertError(language.errors.noData)
    }
  } catch (error) {
    alertError(error)
    return
  }
}
