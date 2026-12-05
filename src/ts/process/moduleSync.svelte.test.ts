// @vitest-environment happy-dom
import { flushSync } from 'svelte'
import { expect, it, vi } from 'vitest'

vi.mock('./modules', () => ({ moduleUpdate: vi.fn() }))

import type { Database } from '../storage/database.svelte'
import { DBState, selectCharacter } from '../stores.svelte'
import { moduleUpdate } from './modules'
import { startModuleSync } from './moduleSync.svelte'

it('re-derives module state when module content or the active module set changes', () => {
    DBState.db = {
        characters: [{ chaId: 'character-1', chatPage: 0, chats: [{ message: [], modules: [] }] }],
        modules: [{ id: 'module-1', name: 'Module', lorebook: [] }],
        enabledModules: [],
        username: 'User',
    } as unknown as Database
    selectCharacter(0)

    startModuleSync()
    flushSync()
    expect(moduleUpdate).toHaveBeenCalledTimes(1)

    DBState.db.modules[0].lorebook.push({ key: 'k', content: 'c' } as never)
    flushSync()
    expect(moduleUpdate).toHaveBeenCalledTimes(2)

    DBState.db.characters[0].chats[0].modules.push('module-1')
    flushSync()
    expect(moduleUpdate).toHaveBeenCalledTimes(3)

    DBState.db.username = 'Renamed'
    flushSync()
    expect(moduleUpdate).toHaveBeenCalledTimes(3)
})
