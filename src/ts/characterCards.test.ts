import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VirtualWriter } from './globalApi.svelte'
import type { character, triggerscript } from './storage/database.svelte'

const mocks = vi.hoisted(() => ({
  downloadFile: vi.fn(async (_name: string, _data: unknown) => {}),
  notifySuccess: vi.fn(),
  alertError: vi.fn(),
  alertClear: vi.fn(),
  alertConfirm: vi.fn(),
  saveAsset: vi.fn(async () => 'saved-asset'),
  db: { characters: [], modules: [], statics: { imports: 0 }, imageCompression: false },
  storage: { cardAssetInfo: vi.fn(), exportCharX: vi.fn() },
  getItems: vi.fn(),
  cardData: '',
  setAlert: vi.fn(),
  alertState: { current: { type: 'none' } },
  waitAlert: vi.fn(),
  alertProgress: vi.fn(),
  readImage: vi.fn(async (_uri: string): Promise<Uint8Array> => new Uint8Array([1, 2, 3])),
  compressImage: vi.fn(async (data: Uint8Array) => data),
  getImageType: vi.fn(() => 'JPEG'),
  reencodeImage: vi.fn(async (data: Uint8Array) => data),
  sleep: vi.fn(async (_ms: number) => {}),
}))

vi.mock('./storage/client', () => ({ forageStorage: { ...mocks.storage, getItems: mocks.getItems } }))
vi.mock('./globalApi.svelte', () => {
  class AppendableBuffer {
    private chunks: Uint8Array[] = []
    get buffer() {
      const length = this.chunks.reduce((sum, chunk) => sum + chunk.length, 0)
      const result = new Uint8Array(length)
      let offset = 0
      for (const chunk of this.chunks) {
        result.set(chunk, offset)
        offset += chunk.length
      }
      return result
    }
    append(chunk: Uint8Array) {
      this.chunks.push(chunk)
    }
  }
  return {
    AppendableBuffer,
    BlankWriter: class {
      async init() {}
      async write() {}
      async end() {}
    },
    LocalWriter: class {},
    VirtualWriter: class {
      buf = new AppendableBuffer()
      get blob() {
        return new Blob([this.buf.buffer])
      }
      close() {}
      write(data: Uint8Array) {
        this.buf.append(data)
      }
    },
    checkCharOrder: vi.fn(),
    forageStorage: {},
    downloadFile: mocks.downloadFile,
    readImage: mocks.readImage,
    requestImmediateSave: vi.fn(),
    saveAsset: mocks.saveAsset,
  }
})

vi.mock('./alert.svelte', () => ({
  alertCardExport: vi.fn(),
  alertConfirm: mocks.alertConfirm,
  alertClear: mocks.alertClear,
  alertError: mocks.alertError,
  setAlert: mocks.setAlert,
  alertState: mocks.alertState,
  waitAlert: mocks.waitAlert,
  alertProgress: mocks.alertProgress,
  alertTOS: vi.fn(),
  alertWait: vi.fn(),
  notifySuccess: mocks.notifySuccess,
  notifyError: vi.fn(),
}))

vi.mock('./media', () => ({
  compressImage: mocks.compressImage,
  getImageType: mocks.getImageType,
}))

vi.mock('./process/files/inlays', () => ({ reencodeImage: mocks.reencodeImage }))

vi.mock('./util', () => ({
  checkNullish: vi.fn(),
  isKnownUri: vi.fn(() => false),
  selectFileByDom: vi.fn(),
  sleep: mocks.sleep,
}))

vi.mock('./preset/presetFiles', () => ({ isSupportedPromptPresetJSON: vi.fn() }))
vi.mock('./storage/database.svelte', () => ({
  getDatabase: vi.fn(() => mocks.db),
  newChatModelDefaults: () => ({}),
  pocketKeiVer: 'test',
  setDatabase: vi.fn(),
}))

vi.mock('./stores.svelte', () => {
  return {
    uiState: { hideIcon: false, moduleBackgroundEmbedding: '' },
    selIdState: { selId: -1 },
  }
})

vi.mock('./rpack/rpack_js', () => ({
  decodeRPack: vi.fn(),
  encodeRPack: vi.fn(async () => new Uint8Array([9])),
}))

vi.mock('./process/processzip', () => ({
  CharXImporter: class {
    cardData = mocks.cardData
    assets = {}
    async parse() {}
  },
  CharXWriter: class {
    writer: { write(data: Uint8Array): void }
    constructor(writer: { write(data: Uint8Array): void }) {
      this.writer = writer
    }
    async init() {}
    async write(_key: string, _data: Uint8Array | string) {}
    async writeJpeg() {}
    async end() {
      await this.writer.write(new Uint8Array([67, 72, 65, 82, 88]))
    }
  },
}))

vi.mock('./characters', () => ({ characterFormatUpdate: vi.fn(), migrateEmotionImagesToAssets: vi.fn() }))
vi.mock('./interchangeability', () => ({
  convertCharacterToModule: vi.fn((char: { name: string }) => ({ name: char.name })),
  convertModuleToCharacter: vi.fn(),
}))
vi.mock('./process/moduleSelection', () => ({ getEnabledModules: vi.fn() }))
vi.mock('./routing', () => ({
  AddonSettingsTab: {},
  openAddonSettings: vi.fn(),
  openSettings: vi.fn(),
  SettingsRoute: {},
}))
vi.mock('./process/zip', () => ({ zip: {} }))
vi.mock('../../shared/fileTypes.mjs', () => ({ getFileType: vi.fn() }))
vi.mock('./download', async importOriginal => ({
  ...(await importOriginal<typeof import('./download')>()),
  downloadFile: mocks.downloadFile,
}))
vi.mock('src/lang', () => ({
  language: {
    lowLevelAccessConfirm: 'Allow low-level access?',
    errors: { noData: 'Invalid or damaged file', legacyCharacterCard: 'Convert with CCEditor' },
    browserDownloadStarted: 'Download started',
    export: 'Export',
    exportAssetsPreparing: 'Preparing assets...',
  },
}))

import { exportCharacterCard, importCharacterProcess, importFile, importFiles, importModule } from './characterCards'
import { prepareImportedModule } from './process/modules'

function character(additionalAssets: [string, string, string][] = []) {
  return {
    name: 'Test Character',
    image: 'avatar-uri',
    globalLore: [],
    additionalAssets,
  } as character
}

describe('character export downloads', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.readImage.mockResolvedValue(new Uint8Array([1, 2, 3]))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('packages stored assets on the server without fetching them individually', async () => {
    const char = character([
      ['a/b', 'assets/a.png', 'png'],
      ['a_b', 'assets/b.png', 'png'],
    ])
    char.image = 'assets/avatar.png'
    mocks.storage.cardAssetInfo.mockResolvedValueOnce({ sizes: [1, 1, 4], needsCompression: false })
    mocks.storage.exportCharX.mockImplementationOnce(async (entries, card, _module, _avatar, write) => {
      expect(entries.map(entry => entry.key)).toEqual(['assets/a.png', 'assets/b.png', 'assets/avatar.png'])
      expect(new Set(entries.map(entry => entry.path)).size).toBe(3)
      expect(card.data.assets.map(asset => asset.uri)).toEqual(entries.map(entry => 'embeded://' + entry.path))
      await write(Uint8Array.of(1, 2))
    })
    await exportCharacterCard(char, 'charx', { spec: 'v3' })
    expect(mocks.alertError.mock.calls).toEqual([])
    expect(mocks.readImage).not.toHaveBeenCalled()
    const blob = mocks.downloadFile.mock.calls[0][1] as Blob
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(Uint8Array.of(1, 2))
  })

  it('keeps image conversion and source order for batch-loaded inline JSON assets', async () => {
    const char = character([
      ['a', 'assets/a.png', 'png'],
      ['b', 'assets/b.png', 'png'],
    ])
    mocks.storage.cardAssetInfo.mockResolvedValueOnce({ sizes: [1, 1], needsCompression: false })
    mocks.getItems.mockResolvedValueOnce([
      { key: 'assets/b.png', value: Uint8Array.of(2) },
      { key: 'assets/a.png', value: Uint8Array.of(1) },
    ])
    mocks.compressImage.mockImplementationOnce(async () => Uint8Array.of(3))
    await exportCharacterCard(char, 'json', { spec: 'v3' })
    expect(mocks.alertError.mock.calls).toEqual([])
    const blob = mocks.downloadFile.mock.calls[0][1] as Blob
    const assets = JSON.parse(await blob.text()).data.assets
    expect(assets.slice(0, 2).map(asset => asset.uri.split(',')[1])).toEqual(['Aw==', 'Ag=='])
  })

  it('exports with the default avatar when the saved image cannot be read', async () => {
    mocks.readImage.mockRejectedValueOnce(new Error('missing image'))
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([1, 2, 3])))
    try {
      await exportCharacterCard(character(), 'png', { spec: 'v3' })
      expect(mocks.downloadFile).toHaveBeenCalledOnce()
      expect(mocks.alertError).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('does not download or report success when an attached asset fails to load', async () => {
    mocks.readImage.mockImplementation(async (uri: string) => {
      if (uri === 'broken-asset') throw new Error('asset read failed')
      return new Uint8Array([1, 2, 3])
    })
    await exportCharacterCard(character([['asset.png', 'broken-asset', 'png']]), 'charx', { spec: 'v3' })
    expect(mocks.downloadFile).not.toHaveBeenCalled()
    expect(mocks.notifySuccess).not.toHaveBeenCalled()
    expect(mocks.alertError).toHaveBeenCalledOnce()
  })

  it('propagates asset failures when an external writer is supplied', async () => {
    mocks.readImage.mockImplementation(async (uri: string) => {
      if (uri === 'broken-external-asset') throw new Error('asset read failed')
      return new Uint8Array([1, 2, 3])
    })
    await expect(
      exportCharacterCard(character([['asset.png', 'broken-external-asset', 'png']]), 'charx', {
        spec: 'v3',
        writer: new VirtualWriter(),
      }),
    ).rejects.toThrow('asset read failed')
    expect(mocks.downloadFile).not.toHaveBeenCalled()
    expect(mocks.notifySuccess).not.toHaveBeenCalled()
    expect(mocks.alertError).not.toHaveBeenCalled()
  })
})

describe('low-level import cancellation', () => {
  const lowLevelCard = (spec: 'chara_card_v2' | 'chara_card_v3') => ({
    spec,
    data: {
      extensions: { risuai: { lowLevelAccess: true, additionalAssets: [['image', 'AQID', 'png']] } },
      assets: [],
    },
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.alertConfirm.mockResolvedValue(false)
    mocks.db.characters = []
    mocks.db.modules = []
  })

  it.each([
    ['character.json', 'chara_card_v2', false],
    ['character.charx', 'chara_card_v3', false],
    ['module.module.charx', 'chara_card_v3', true],
  ] as const)('dismisses progress without an error or imported data for %s', async (name, spec, module) => {
    mocks.cardData = JSON.stringify(lowLevelCard(spec))
    const data = new TextEncoder().encode(mocks.cardData)
    const result = module ? await importModule({ name, data }) : await importCharacterProcess({ name, data })
    expect(result).toBe(module ? false : null)
    expect(mocks.alertConfirm).toHaveBeenCalledOnce()
    expect(mocks.alertClear).toHaveBeenCalledOnce()
    expect(mocks.alertError).not.toHaveBeenCalled()
    expect(mocks.notifySuccess).not.toHaveBeenCalled()
    expect(mocks.saveAsset).not.toHaveBeenCalled()
    expect(mocks.db.characters).toEqual([])
    expect(mocks.db.modules).toEqual([])
  })

  it('imports the character and its assets when permission is granted', async () => {
    mocks.alertConfirm.mockResolvedValueOnce(true)
    const data = new TextEncoder().encode(JSON.stringify(lowLevelCard('chara_card_v2')))
    expect(await importCharacterProcess({ name: 'character.json', data })).toBe(0)
    expect(mocks.saveAsset).toHaveBeenCalledOnce()
    expect(mocks.db.characters).toMatchObject([{ lowLevelAccess: true }])
    expect(mocks.alertError).not.toHaveBeenCalled()
  })

  it('imports an exported module CharX dropped through importFile as a module', async () => {
    mocks.alertConfirm.mockResolvedValueOnce(true)
    const card = lowLevelCard('chara_card_v3')
    mocks.cardData = JSON.stringify({ ...card, data: { ...card.data, name: 'Pack' } })
    await importFile('Pack.module.charx', new Uint8Array())
    expect(mocks.db.modules).toMatchObject([{ name: 'Pack' }])
    expect(mocks.db.characters).toEqual([])
  })
})

it('holds later files and batches until a failed file error is dismissed', async () => {
  vi.clearAllMocks()
  mocks.db.modules = []
  mocks.cardData = JSON.stringify({ spec: 'chara_card_v3', data: { name: 'Pack', extensions: {}, assets: [] } })
  mocks.alertError.mockImplementationOnce(() => {
    mocks.alertState.current = { type: 'error' }
  })
  let dismiss = () => {}
  mocks.waitAlert.mockImplementationOnce(
    () =>
      new Promise<void>(resolve => {
        dismiss = () => {
          mocks.alertState.current = { type: 'none' }
          resolve()
        }
      }),
  )
  const file = (name: string) => new File([], `${name}.module.charx`)
  const unreadable = { getFile: () => Promise.reject(new Error('Unreadable')) }
  void importFiles([file('first'), unreadable, file('second')])
  const importing = importFiles([file('next batch')])
  await vi.waitFor(() => expect(mocks.waitAlert).toHaveBeenCalledOnce())
  expect(mocks.db.modules).toHaveLength(1)
  dismiss()
  await importing
  expect(mocks.db.modules).toHaveLength(3)
  expect(mocks.alertError).toHaveBeenCalledOnce()
})

it('rejects a V1 card with the converter hint instead of importing it', async () => {
  vi.clearAllMocks()
  mocks.db.characters = []
  const data = new TextEncoder().encode(JSON.stringify({ name: 'Old', description: 'desc', first_mes: 'hi' }))
  expect(await importCharacterProcess({ name: 'old.json', data })).toBeUndefined()
  expect(mocks.alertError).toHaveBeenCalledWith('Convert with CCEditor')
  expect(mocks.db.characters).toEqual([])
})

it('keeps the legacy depth prompt from the card extensions', async () => {
  vi.clearAllMocks()
  mocks.db.characters = []
  const card = {
    spec: 'chara_card_v3',
    data: { name: 'Card', extensions: { depth_prompt: { depth: 4, prompt: 'Stay in voice' } }, assets: [] },
  }
  await importCharacterProcess({ name: 'card.json', data: new TextEncoder().encode(JSON.stringify(card)) })
  expect(mocks.db.characters).toMatchObject([{ depth_prompt: { depth: 4, prompt: 'Stay in voice' } }])
  expect(mocks.db.characters[0]).not.toHaveProperty('extentions.depth_prompt')
})

const legacyTriggers = (): triggerscript[] => [
  { comment: 'Legacy', type: 'manual', conditions: [], effect: [{ type: 'stop' }] },
]
const currentTriggers = [
  { effect: [{ type: 'v2Header' }] },
  { comment: 'Legacy', effect: [{ type: 'v2StopPromptSending' }] },
]

it('converts imported character triggers to V2 before storing them', async () => {
  mocks.db.characters = []
  const card = {
    spec: 'chara_card_v3',
    data: { name: 'Synthetic character', extensions: { risuai: { triggerscript: legacyTriggers() } }, assets: [] },
  }
  await importCharacterProcess({ name: 'card.json', data: new TextEncoder().encode(JSON.stringify(card)) })
  expect(mocks.db.characters[0].triggerscript).toMatchObject(currentTriggers)
})

it('converts imported module triggers to V2 before storing them', async () => {
  const module = await prepareImportedModule({
    id: '',
    name: 'Synthetic module',
    description: '',
    trigger: legacyTriggers(),
  })
  expect(module?.trigger).toMatchObject(currentTriggers)
})
