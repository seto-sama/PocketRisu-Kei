import { describe, expect, it, vi } from 'vitest'
import { Buffer } from 'buffer'
import { changeUserPersona, createUserPersona, deleteUserPersona, exportUserPersona } from './persona'
import { alertConfirm } from './alert.svelte'
import { clearUndoHistory, undoLastAction } from './undo'

const mocks = vi.hoisted(() => {
    const database: any = {}
    const downloadFile = vi.fn(async () => {})
    const readAvatarImageOrDefault = vi.fn()
    const writePng = vi.fn(async (_image: Uint8Array, _metadata: Record<string, string>) => new Uint8Array([9, 8, 7]))
    return {
        database,
        downloadFile,
        readAvatarImageOrDefault,
        writePng,
    }
})

vi.mock('./storage/database.svelte', () => ({
    getDatabase: () => mocks.database,
}))
vi.mock('./stores.svelte', () => ({ DBState: { db: mocks.database } }))
vi.mock('svelte-sonner', () => ({ toast: { dismiss: vi.fn() } }))
vi.mock('./util', () => ({
    selectSingleImageFile: vi.fn(),
    selectSingleImportFile: vi.fn(),
}))
vi.mock('./alert.svelte', () => ({
    alertConfirm: vi.fn(),
    alertError: vi.fn(),
    notifySuccess: vi.fn(),
    notifyError: vi.fn(),
}))
vi.mock('./globalApi.svelte', () => ({
    AppendableBuffer: class {},
    requestImmediateSave: vi.fn(),
    saveAsset: vi.fn(async () => ''),
}))
vi.mock('./process/files/inlays', () => ({ reencodeImage: async (image: Uint8Array) => image }))
vi.mock('./pngChunk', () => ({ PngChunk: { write: mocks.writePng, readGenerator: vi.fn() } }))
vi.mock('./avatarImage', () => ({ readAvatarImageOrDefault: mocks.readAvatarImageOrDefault }))
vi.mock('./download', () => ({ downloadFile: mocks.downloadFile }))

describe('exportUserPersona', () => {
    it('exports the selected persona snapshot after its avatar read completes', async () => {
        mocks.database.selectedPersona = 0
        mocks.database.username = 'Edited Persona'
        mocks.database.personaPrompt = 'Edited prompt'
        mocks.database.userNote = 'Edited note'
        mocks.database.userIcon = 'edited-avatar'
        mocks.database.personas = [
            { id: 'persona-1', name: 'Old Persona', personaPrompt: 'Old prompt', note: 'Old note', icon: 'old-avatar' },
            {
                id: 'persona-2',
                name: 'Other Persona',
                personaPrompt: 'Other prompt',
                note: 'Other note',
                icon: 'other-avatar',
            },
        ]

        let resolveAvatar!: (image: Uint8Array) => void
        mocks.readAvatarImageOrDefault.mockReturnValue(
            new Promise<Uint8Array>(resolve => {
                resolveAvatar = resolve
            }),
        )

        const exporting = exportUserPersona(0)

        expect(mocks.readAvatarImageOrDefault).toHaveBeenCalledWith('edited-avatar')

        changeUserPersona(1, 'noSave')
        Object.assign(mocks.database.personas[0], {
            name: 'Changed while exporting',
            personaPrompt: 'Changed prompt',
            note: 'Changed note',
        })
        resolveAvatar(new Uint8Array([1, 2, 3]))

        await exporting

        const metadata = mocks.writePng.mock.calls[0][1].persona
        expect(JSON.parse(Buffer.from(metadata, 'base64').toString('utf-8'))).toEqual({
            name: 'Edited Persona',
            personaPrompt: 'Edited prompt',
            note: 'Edited note',
        })
        expect(mocks.downloadFile).toHaveBeenCalledWith('Edited Persona_export.png', new Uint8Array([9, 8, 7]))
    })
})

it('selects newly created personas and the last remaining persona on deletion, with recoverable saved edits', async () => {
    clearUndoHistory()
    Object.assign(mocks.database, {
        personas: [
            { id: 'first', name: 'First' },
            { id: 'last', name: 'Last' },
        ],
        selectedPersona: 0,
        username: 'Edited first',
        personaPrompt: 'Edited prompt',
        userNote: 'Note',
        userIcon: 'avatar',
    })
    createUserPersona()
    expect(mocks.database.selectedPersona).toBe(2)
    const created = mocks.database.personas[2]
    changeUserPersona(0)
    vi.mocked(alertConfirm).mockResolvedValueOnce(true)
    await deleteUserPersona(0)
    expect(mocks.database.personas[mocks.database.selectedPersona].id).toBe(created.id)
    expect(mocks.database.username).toBe(created.name)
    expect(await undoLastAction()).toBe(true)
    expect(mocks.database.personas[0]).toMatchObject({
        id: 'first',
        name: 'Edited first',
        personaPrompt: 'Edited prompt',
    })
    expect(mocks.database.personas[mocks.database.selectedPersona].id).toBe(created.id)
})
