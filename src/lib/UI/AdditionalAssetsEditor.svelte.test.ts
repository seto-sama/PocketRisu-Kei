// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { language } from 'src/lang'
import { applyDatabaseDefaults } from 'src/ts/storage/databaseDefaults'
import type { character, Database } from 'src/ts/storage/database.svelte'
import { DBState } from 'src/ts/stores.svelte'
import { canUndo, clearUndoHistory, undoLastAction } from 'src/ts/undo'
import { cleanupMounted, createTarget, mountTest } from '../__testMount'
import AdditionalAssetsEditor from './AdditionalAssetsEditor.svelte'

afterEach(async () => {
  clearUndoHistory()
  await cleanupMounted()
})

it('renames every matching asset at once and undoes it', async () => {
  const additionalAssets = ['cat_happy', 'dog_happy', 'cat_sad'].map(name => [name, `${name}.css`, 'css'])
  const db = { characters: [{ chaId: 'hero', name: 'Hero', chats: [], additionalAssets }] } as unknown as Database
  applyDatabaseDefaults(db)
  DBState.db = db
  const hero = () => DBState.db.characters[0] as character
  const names = () => hero().additionalAssets!.map(asset => asset[0])
  const target = createTarget()
  mountTest(AdditionalAssetsEditor, {
    target,
    props: {
      get assets() {
        return hero().additionalAssets!
      },
      onChange: assets => (hero().additionalAssets = assets),
    },
  })
  const click = async (label: string) => {
    target.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click()
    await tick()
  }
  const fill = async (label: string, text: string) => {
    const field = target.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
    field.value = text
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await tick()
  }

  await click(language.renameAssets)
  await fill(language.find, 'CAT_')
  await fill(language.popupEditorReplace, 'kitty_')
  await click(language.popupEditorReplaceAll)
  expect(names()).toEqual(['kitty_happy', 'dog_happy', 'kitty_sad'])

  await vi.waitFor(() => expect(canUndo()).toBe(true))
  await undoLastAction()
  expect(names()).toEqual(['cat_happy', 'dog_happy', 'cat_sad'])
})
