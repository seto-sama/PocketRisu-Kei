import { beforeEach, expect, it, vi } from 'vitest'
import { makeHashedStorageKey } from './persistentKv'
import { scanDatabaseContent } from './scanDatabaseContent'

const { database, scanServer } = vi.hoisted(() => ({
    database: { characters: [] as any[] },
    scanServer: vi.fn(),
}))
vi.mock('./database.svelte', () => ({ getDatabase: () => database }))
vi.mock('./autoStorage', () => ({
    forageStorage: { Init: vi.fn(), realStorage: { scanContentReferences: scanServer } },
}))
beforeEach(() => {
    database.characters = []
    scanServer.mockReset()
})

it('protects server changes even when a loaded chat is stale, and retains local unsaved references', async () => {
    const placeholder = { id: 'unopened', _placeholder: true, message: [] }
    database.characters = [
        {
            firstMessage: '{{inlay::greeting}}',
            alternateGreetings: ['{{inlay::alternate}}'],
            chats: [
                { id: 'loaded', message: [{ data: '{{inlay::local}}', swipes: ['{{inlay::swipe}}'] }] },
                placeholder,
            ],
        },
    ]
    scanServer.mockResolvedValue({
        kind: 'inlay',
        scannedAt: 1,
        totalMessages: 2,
        refCounts: { addedByOtherDevice: 1, unopened: 1 },
    })
    expect((await scanDatabaseContent('inlay', ['addedByOtherDevice', 'unopened'])).refCounts).toEqual({
        addedByOtherDevice: 1,
        unopened: 1,
        greeting: 1,
        alternate: 1,
        local: 1,
        swipe: 1,
    })
    expect(scanServer).toHaveBeenCalledExactlyOnceWith('inlay', ['addedByOtherDevice', 'unopened'])
    expect(placeholder.message).toEqual([])
})

it('protects server and unsaved local translations, including masked sources, swipes and summaries', async () => {
    const key = (text: string) => makeHashedStorageKey('cache/llm-translate/', text)
    database.characters = [
        {
            firstMessage: 'greeting',
            chats: [
                {
                    message: [
                        { data: '수정 <span translate="no">skip</span>', swipes: ['alternate'] },
                        { data: 'comment', isComment: true, swipes: ['comment swipe'] },
                    ],
                    hypaV3Data: { summaries: [{ text: 'summary' }] },
                },
            ],
        },
    ]
    const used = await Promise.all(
        ['remote', 'greeting', '수정 <x-notrans n="0"></x-notrans>', 'alternate', 'summary'].map(key),
    )
    scanServer.mockResolvedValue({ keys: [used[0]] })
    const candidates = [...used, await key('comment'), await key('comment swipe')]
    expect(await scanDatabaseContent('translation-cache', candidates)).toEqual(new Set(used))
})

it('aborts cleanup when the server is unavailable', async () => {
    scanServer.mockRejectedValue(new Error('offline'))
    await expect(scanDatabaseContent('translation-cache', ['known'])).rejects.toThrow('offline')
})
