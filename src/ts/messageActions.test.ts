import { expect, it } from 'vitest'
import {
  messageActionsFromLayout,
  messageMenuLayout,
  normalizeMessageActions,
  placeMessageActions,
} from './messageActions'

it('reads the message buttons saved by RisuAI and keeps them through the editor', () => {
  const { keys, hidden } = messageMenuLayout(
    normalizeMessageActions([
      { id: 'cut', place: 'always' },
      { id: 'copy', place: 'hidden' },
      { id: 'unknown', place: 'menu' },
    ]),
  )
  expect(keys[0]).toBe('cut')
  expect(hidden).toEqual(['copy'])
  expect(keys).toContain('addImage')
  expect(keys).not.toContain('unknown')
  expect(messageMenuLayout(messageActionsFromLayout(keys, hidden))).toEqual({ keys, hidden })
})

it('splits the shown actions between the toolbar and the menu', () => {
  const actions = messageActionsFromLayout(['edit', 'divider:narrow', 'copy', 'tts', 'divider:menu', 'branch'], ['tts'])
  const place = (narrow: boolean, hasMenu = true) => placeMessageActions(actions, { narrow, hasMenu, editing: false })
  expect(place(false)).toEqual({ toolbar: ['edit', 'copy'], menu: ['branch'] })
  expect(place(true)).toEqual({ toolbar: ['edit'], menu: ['copy', 'branch'] })
  // The first message has no menu to hold them.
  expect(place(true, false).toolbar).toContain('copy')
})
