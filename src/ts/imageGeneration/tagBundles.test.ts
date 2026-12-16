import { expect, it } from 'vitest'
import type { RisuModule } from '../process/modules'
import type { loreBook } from '../storage/database.svelte'
import { createImageStylePreset } from './stylePresets'
import {
    expandImageTagBundles,
    getImageTagBundleLorebook,
    listImageTagBundles,
    saveImageTagBundleLorebook,
} from './tagBundles'

function book(comment: string, content: string): loreBook {
    return {
        comment,
        content,
        key: '',
        secondkey: '',
        mode: 'normal',
        insertorder: 1000,
        alwaysActive: false,
        selective: false,
    }
}

it('reads character and UUID-bound module sections, resolving only char/user and preferring character names', () => {
    const content = [
        '## Character Image Tags',
        'Introduction',
        '',
        "### {{char}}'s tags",
        '',
        'aqua hair, {{{twintails}}}, {{user}}, {{getvar::outfit}}',
        '',
        '### Hatsune Miku',
        'singer',
        '### Empty',
        '',
    ].join('\r\n')
    const db = {
        username: 'Test User',
        modules: [
            {
                id: 'module',
                name: 'Illustration',
                description: '',
                lorebook: [book('Unbound', '### Unbound\nignored'), book('Other', '### Ignored\nignored')],
            },
        ],
    }
    saveImageTagBundleLorebook(db, "### miku's tags\nignored\n### Stage Outfit\nidol, headset microphone", 'module')
    getImageTagBundleLorebook(db, 'module')!.comment = 'Renamed outfits'
    const current = { name: 'Hatsune Miku', nickname: 'Miku', globalLore: [book('lb-xnai.lb.extra', content)] }
    const bundles = listImageTagBundles(db, current)
    expect(bundles.map(bundle => [bundle.name, bundle.source])).toEqual([
        ["Miku's tags", 'Hatsune Miku'],
        ['Hatsune Miku', 'Hatsune Miku'],
        ['Stage Outfit', 'Illustration'],
    ])
    expect(bundles[0].content).toBe('aqua hair, {{{twintails}}}, Test User, {{getvar::outfit}}')
    expect(current.globalLore[0].content).toBe(content)
})

it('expands multiple references inside weight wrappers while preserving unknown names', () => {
    const bundles = [
        { name: 'Miku', content: 'aqua hair, {{{twintails}}}', source: 'Hatsune Miku' },
        { name: 'Stage Outfit', content: 'idol, headset microphone', source: 'Character' },
    ]
    const prompt =
        '{{{### Miku}}}, 1.3::### Stage Outfit:: | (### Miku:0.8), ### Miku Append, #### Miku, >>C3|### Miku<<'
    expect(expandImageTagBundles(prompt, bundles)).toEqual({
        prompt: '{{{aqua hair, {{{twintails}}}}}}, 1.3::idol, headset microphone:: | (aqua hair, {{{twintails}}}:0.8), ### Miku Append, #### Miku, >>C3|aqua hair, {{{twintails}}}<<',
        bundleNames: ['Miku', 'Stage Outfit'],
    })
})

it('stores an inactive bundle lorebook with a stable UUID and keeps editing it after rename', () => {
    const moduleId = 'illustration'
    const db: { modules: RisuModule[] } = {
        modules: [{ id: moduleId, name: 'Illustration', description: '', lorebook: [] }],
    }
    createImageStylePreset(db, 'Ink', 'ink', '', { moduleId })
    const originalStyle = structuredClone(db.modules[0].lorebook![0])
    saveImageTagBundleLorebook(db, '### Miku\nboy', moduleId)
    expect(db.modules).toHaveLength(1)
    const bundleBook = getImageTagBundleLorebook(db, moduleId)!
    const id = db.modules[0].imageTagBundleLorebookId
    expect(id).toBeTruthy()
    expect(bundleBook).toMatchObject({
        key: '',
        alwaysActive: false,
        content: '### Miku\nboy',
        extentions: { risu_imageTagBundleId: id },
    })
    bundleBook.comment = 'Renamed characters'
    saveImageTagBundleLorebook(db, '### Stage Outfit\nidol', moduleId)
    expect(db.modules[0].lorebook).toHaveLength(2)
    expect(db.modules[0].lorebook![0]).toEqual(originalStyle)
    expect(db.modules[0].imageTagBundleLorebookId).toBe(id)
    expect(getImageTagBundleLorebook(db, moduleId)).toMatchObject({
        comment: 'Renamed characters',
        content: '### Stage Outfit\nidol',
    })
})
