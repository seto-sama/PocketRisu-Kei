// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest'
import { language } from 'src/lang'
import { createBaseV3 } from '../characterCards'
import { convertModuleToCharacter } from '../interchangeability'
import { encodeModuleLegacy, type RisuModule } from '../process/modules'
import { zip } from '../process/zip'
import { assistantState, readAttachment } from './assistantClient.svelte'

// Without save methods here, saving an asset fails the read.
const storage = vi.hoisted(() => ({ decodeFile: vi.fn() }))
vi.mock('../storage/client', () => ({ forageStorage: storage }))
const identity = vi.hoisted(() => async (data: Uint8Array) => data)
vi.mock('../rpack/rpack_js', () => ({ decodeRPack: identity, encodeRPack: identity }))

const lore = { key: 'moon', secondkey: '', comment: '', content: 'lore', mode: 'normal', insertorder: 1 } as const
const module: RisuModule = {
  id: 'sample',
  name: 'Sample',
  description: 'about',
  icon: 'assets/icon.png',
  lorebook: [{ ...lore, alwaysActive: false, selective: false }],
  regex: [{ comment: '', in: 'a', out: 'b', type: 'editdisplay' }],
  trigger: [],
}
const { icon: _icon, id: _id, ...content } = module

async function charx(name: string, data: unknown, embedded?: RisuModule) {
  const writer = new zip.ZipWriter(new zip.Uint8ArrayWriter())
  await writer.add('assets/image.png', new zip.Uint8ArrayReader(Uint8Array.of(1)))
  if (embedded) await writer.add('module.risum', new zip.Uint8ArrayReader(await encodeModuleLegacy(embedded)))
  await writer.add('card.json', new zip.TextReader(JSON.stringify({ data })))
  return new File([await writer.close()], name)
}
const read = async (file: File) => JSON.parse((await readAttachment(file)).text)

beforeEach(() => {
  assistantState.provider = 'api'
})

it('reads a character with the scripts and lorebook of its embedded module', async () => {
  const card = { name: 'Sample', assets: [{ name: 'main' }], character_book: { scan_depth: 3, entries: [] } }
  const { lorebook: entries, regex, trigger } = module
  expect(await read(await charx('a.charx', card, module))).toEqual({
    name: 'Sample',
    character_book: { scan_depth: 3, entries },
    regex,
    trigger,
  })
})

it('restores module fields from a module exported as CharX', async () => {
  const source = {
    ...content,
    lowLevelAccess: true,
    hideIcon: true,
    backgroundEmbedding: '<b></b>',
    namespace: 'space',
    customModuleToggle: 'key=Label',
  }
  const role = { ...module.lorebook[0], content: '@@indicator character_desc\n\nrole' }
  const card = convertModuleToCharacter({ ...source, id: '', lorebook: [...source.lorebook, role] })
  const attached = await read(await charx('a.module.charx', createBaseV3(card).data, module))
  expect(attached).toMatchObject({ ...source, lorebook: [...source.lorebook, { content: role.content }] })
})

it('converts the card lorebook of a module CharX without an embedded module', async () => {
  const entry = { keys: ['moon'], content: 'text', insertion_order: 5, constant: true }
  const { lorebook } = await read(await charx('a.module.charx', { character_book: { entries: [entry] } }))
  expect(lorebook).toMatchObject([{ key: 'moon', content: 'text', insertorder: 5, alwaysActive: true }])
})

it('reads risum and risup files without their images', async () => {
  const risum = new File([(await encodeModuleLegacy(module)) as Uint8Array<ArrayBuffer>], 'a.risum')
  expect(await read(risum)).toEqual({ ...content, id: module.id })
  storage.decodeFile.mockResolvedValueOnce({ name: 'Preset', image: 'assets/cover.png' })
  const preset = await read(new File([''], 'a.risup'))
  expect(preset.name).toBe('Preset')
  expect(preset).not.toHaveProperty('image')
})

it.each(['a.charx', 'a.module.charx', 'a.risum', 'a.risup', 'a.risupreset'])(
  'reports unreadable %s and refuses it in ChatGPT mode',
  async name => {
    const attach = () => readAttachment(new File(['broken'], name))
    await expect(attach()).rejects.toThrow(language.assistant.attachmentUnreadable(name))
    assistantState.provider = 'codex'
    await expect(attach()).rejects.toThrow(language.assistant.attachmentApiOnly(name))
  },
)
