// @vitest-environment happy-dom
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { cleanupMounted, createTarget, mountTest } from 'src/lib/__testMount'
import type { character, Database } from '../storage/database.svelte'

//#region module mocks

const mocks = vi.hoisted(() => ({
  DBState: {
    db: {
      hideAllImages: true,
      assetMaxDifference: 0,
      characters: [{ chatPage: 0, chats: [{}], defaultVariables: '' }],
      globalChatVariables: {},
      templateDefaultVariables: '',
    } as unknown as Database,
  },
}))

vi.mock(import('../storage/database.svelte'), () => ({
  pocketKeiVer: 'test',
  getCurrentCharacter: () => null as unknown as character,
  getDatabase: () => mocks.DBState.db,
}))

vi.mock(import('../globalApi.svelte'), () => ({
  aiWatermarkingLawApplies: () => false,
  getFileSrc: async (path: string) => `/resolved/${path}`,
}))

vi.mock(import('../stores.svelte'), () => ({
  DBState: mocks.DBState,
  selIdState: { selId: 0 },
}))

vi.mock(import('../process/modules'), () => ({ getModuleAssets: () => [] }))
vi.mock(import('../process/scripts'), () => ({
  processScriptFull: async (_char: unknown, data: string) => ({ data }),
}))

//#endregion

import { IMAGE_NOTICE_ATTRIBUTE } from './imageNotice'
import { parseOnboardingHTML, prepareMarkdownSource, renderPreparedMarkdown } from './parser'
import { trimMarkdown } from './htmlSanitize'
import { language } from 'src/lang'
import AdditionalAssetsEditor from 'src/lib/UI/AdditionalAssetsEditor.svelte'
import type { simpleCharacterArgument } from './types'
import { hiddenImageSrc, hideCssImageUrls } from './hideImages'

beforeEach(() => {
  mocks.DBState.db.hideAllImages = true
  mocks.DBState.db.colorScheme = undefined
})

afterEach(cleanupMounted)

const noticeChar: simpleCharacterArgument = {
  type: 'simple',
  chaId: 'notice',
  name: 'notice',
  customscript: [],
  additionalAssets: [['shared', 'shared.png', 'png']],
}
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html').body
const placeholderUrl = `url("${hiddenImageSrc}")`
const leaked = 'https://example.com/leak.png'

describe('hideCssImageUrls', () => {
  it('recognizes escaped function names outside strings and comments', () => {
    const prefix = String.raw`"url(a)" /* url(b) */ my\75 rl(c) `
    expect(hideCssImageUrls(prefix + String.raw`\75 rl(d)`)).toBe(prefix + placeholderUrl)
    expect(hideCssImageUrls(String.raw`.x{background:i\6d age-set("a.png" 1x)}`)).toContain(placeholderUrl)
  })

  it('replaces whole url() calls, quoted parentheses included', () => {
    expect(hideCssImageUrls(`background-image:linear-gradient(red, blue), url('a(1).png')`)).toBe(
      `background-image:linear-gradient(red, blue), ${placeholderUrl}`,
    )
  })

  it('replaces image-set as a whole', () => {
    expect(hideCssImageUrls(`background-image:-webkit-image-set("a.png" 1x, url(b.png) 2x)`)).toBe(
      `background-image:${placeholderUrl}`,
    )
  })

  it('leaves fonts and cursors alone', () => {
    const out = hideCssImageUrls(
      `@font-face{font-family:x;src:url(x.woff2)}.a{cursor:url(c.png),auto;background:url(${leaked})}`,
    )
    expect(out).toContain('url(x.woff2)')
    expect(out).toContain('url(c.png)')
    expect(out).not.toContain(leaked)
  })

  it('reaches into nested at-rules and keyframes', () => {
    const out = hideCssImageUrls(
      `@media (min-width:1px){.a{background:url(${leaked})}}@keyframes k{from{background:url(${leaked})}}`,
    )
    expect(out).not.toContain(leaked)
  })
})

describe('sanitized markup', () => {
  it('swaps image sources on elements and inline styles', () => {
    const body = parse(
      trimMarkdown(
        `<img src="${leaked}" srcset="${leaked} 2x" alt="x"><div style="color:red;background:url(${leaked})"></div>`,
      ),
    )
    const img = body.querySelector('img')
    expect(img.getAttribute('src')).toBe(hiddenImageSrc)
    expect(img.hasAttribute('srcset')).toBe(false)
    expect(body.querySelector('div').getAttribute('style')).toContain('color:red')
    expect(body.innerHTML).not.toContain(leaked)
  })
})

describe('hidden image theming', () => {
  it('themes every placeholder in cached output with the scheme current at render time', () => {
    const html = `<img src="${hiddenImageSrc}"><div style="background:url(&quot;${hiddenImageSrc}&quot;)"></div><style>.a{background:url("${hiddenImageSrc}")}</style>`
    for (const darkbg of ['#111111', '#222222']) {
      mocks.DBState.db.colorScheme = { darkbg } as Database['colorScheme']
      const out = trimMarkdown(html)
      expect(out).not.toContain(hiddenImageSrc)
      expect(decodeURIComponent(out).split(darkbg)).toHaveLength(4)
    }
  })
})

describe('image notices', () => {
  const char = noticeChar
  const render = async (input: string, mode: 'normal' | 'back') =>
    parse(await renderPreparedMarkdown(await prepareMarkdownSource(input, char, mode), mode))

  it('names a missing img asset in chat, intact through markdown', async () => {
    mocks.DBState.db.hideAllImages = false
    const body = await render('see {{img::gone_*1*}} here', 'normal')
    const notice = body.querySelector(`[${IMAGE_NOTICE_ATTRIBUTE}="missingImage"]`)
    expect(notice?.textContent).toContain('gone_*1*')
  })

  it('explains plain hidden images only where chat bodies mount, keeping sized and interactive ones', async () => {
    const hidden = `[${IMAGE_NOTICE_ATTRIBUTE}="hidden"]`
    const rendered = async (input: string) =>
      renderPreparedMarkdown(await prepareMarkdownSource(input, char, 'normal'), 'normal')
    const plain = await rendered('<table><tr><td><img src="{{raw::shared}}" alt="shared"></td></tr></table>')
    expect(parse(plain).querySelector(hidden)).toBeNull()
    const body = parse(trimMarkdown(plain, true))
    expect(body.querySelector(`td > ${hidden}`)?.textContent).toContain(language.hideAllImages)
    expect(body.querySelector('img')).toBeNull()

    for (const attribute of ['width="40"', 'risu-btn="open"']) {
      const kept = parse(trimMarkdown(await rendered(`<div><img ${attribute} src="{{raw::shared}}"></div>`), true))
      expect(kept.querySelector('img')?.hasAttribute('data-risu-hidden-image')).toBe(true)
      expect(kept.querySelector(hidden)).toBeNull()
    }
  })

  it('nests no button in a notice, since cards put images inside buttons', async () => {
    const body = await render('<button type="button">{{img::shared}}</button>', 'normal')
    const notice = body.querySelector(`button [${IMAGE_NOTICE_ATTRIBUTE}="hidden"]`)
    expect(notice?.querySelector('[role="button"][tabindex="0"]')?.textContent).toBe(language.hideAllImages)
    expect(notice?.querySelector('button')).toBeNull()
  })

  it('leaves onboarding images visible', async () => {
    const html = await parseOnboardingHTML(
      '{{img::shared}}<img src="https://example.com/a.png"><div style="background:url(b.png)" risu-change-var-mode="toggle" risu-onboarding-action="done"></div>',
      char as unknown as character,
    )
    expect(html).toContain('/resolved/shared.png')
    expect(html).toContain('https://example.com/a.png')
    expect(html).toContain('url(b.png)')
    expect(html).toContain('risu-onboarding-action="done"')
    expect(html).toContain('risu-change-var-mode="toggle"')
    expect(html).not.toContain(hiddenImageSrc)
  })
})

it('hides thumbnails in the asset editor', async () => {
  const mountEditor = () => {
    const target = createTarget()
    mountTest(AdditionalAssetsEditor, { target, props: { assets: noticeChar.additionalAssets!, onChange: () => {} } })
    return target
  }
  vi.stubGlobal('IntersectionObserver', undefined)
  const hidden = mountEditor()
  mocks.DBState.db.hideAllImages = false
  const shown = mountEditor()
  await vi.waitFor(() => expect(shown.querySelector('img')?.getAttribute('src')).toBe('/resolved/shared.png'))
  expect(hidden.querySelector('img')).toBeNull()
})
