// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import type { hubType } from 'src/ts/characterCards'
import RealmHubIcon from './RealmHubIcon.svelte'

vi.mock('src/ts/stores.svelte', () => ({ DBState: { db: { language: 'en', hideAllImages: false } } }))
vi.mock('src/ts/util', () => ({ parseMultilangString: (text: string) => ({ en: text }) }))
vi.mock('src/ts/network/proxy', () => ({ getRealmProxyUrl: (path: string) => `/synthetic-realm${path}` }))
vi.mock('src/ts/realmMute', () => ({ muteRealmCharacter: vi.fn(), muteRealmCreator: vi.fn() }))
vi.mock('src/lang', () => ({ language: { loading: 'Loading' } }))

const components: ReturnType<typeof mount>[] = []

afterEach(async () => {
    await Promise.all(components.splice(0).map(component => unmount(component)))
    document.body.replaceChildren()
    vi.unstubAllGlobals()
})

it.each([false, true])(
    'keeps a placeholder until image load or error, including source changes (icons=%s)',
    async iconOnly => {
        const preloaded: HTMLImageElement[] = []
        vi.stubGlobal('Image', function () {
            const image = document.createElement('img')
            Object.defineProperties(image, { naturalWidth: { value: 640 }, naturalHeight: { value: 800 } })
            preloaded.push(image)
            return image
        })
        const chara = $state({
            id: 'synthetic-character',
            name: 'Synthetic character',
            desc: 'Description',
            img: 'first.webp',
            tags: [],
        } as hubType)
        const target = document.createElement('div')
        document.body.appendChild(target)
        components.push(
            mount(RealmHubIcon, {
                target,
                props: {
                    get chara() {
                        return chara
                    },
                    iconOnly,
                },
            }),
        )
        await tick()

        expect(target.querySelector('[role="status"]')).not.toBeNull()
        const first = iconOnly ? preloaded.at(-1)! : target.querySelector('img')!
        first.dispatchEvent(new Event('load'))
        await tick()
        expect(target.querySelector('[role="status"]')).toBeNull()
        expect(target.querySelector('img')?.getAttribute('src')).toContain('first.webp')

        chara.img = 'second.webp'
        await tick()
        expect(target.querySelector('[role="status"]')).not.toBeNull()
        const second = iconOnly ? preloaded.at(-1)! : target.querySelector('img')!
        second.dispatchEvent(new Event('error'))
        await tick()
        expect(target.querySelector('[role="status"]')).toBeNull()
        expect(target.querySelector('img')).toBeNull()
        expect(target.querySelector('button svg')).not.toBeNull()
    },
)
