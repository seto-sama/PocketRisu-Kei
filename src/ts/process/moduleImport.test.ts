// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  cardAssetInfo: async (keys: string[]) => ({ sizes: keys.map(() => null) }),
  saveCardAssets: vi.fn(),
}))
vi.mock(import('../alert.svelte'), () => ({
  alertClear: vi.fn(),
  alertConfirm: mocks.confirm,
  alertError: vi.fn(),
  alertWait: vi.fn(),
  notifySuccess: vi.fn(),
}))
vi.mock(import('../globalApi.svelte'), () => ({}) as never)
vi.mock(import('../storage/client'), () => ({ forageStorage: mocks }) as never)
vi.mock(import('../rpack/rpack_js'), () => ({ decodeRPack: async (data: Uint8Array) => data, encodeRPack: vi.fn() }))

import { Buffer } from 'buffer'
import { prepareImportedModule, readModule, type RisuModule } from './modules'

function risum(module: RisuModule, ...assets: Uint8Array[]) {
  const main = Buffer.from(JSON.stringify({ type: 'risuModule', module }))
  const length = (value: number) => {
    const bytes = Buffer.alloc(4)
    bytes.writeUInt32LE(value)
    return bytes
  }
  return Buffer.concat([
    Buffer.from([111, 0]),
    length(main.length),
    main,
    ...assets.flatMap(asset => [Buffer.from([1]), length(asset.length), asset]),
    Buffer.from([0]),
  ])
}

const importedModule = (fields: Partial<RisuModule> = {}): RisuModule => ({
  name: 'Imported',
  description: '',
  id: 'source-id',
  ...fields,
})

describe('prepareImportedModule', () => {
  beforeEach(() => {
    mocks.confirm.mockReset()
    mocks.saveCardAssets.mockReset()
  })

  it('drops a bundled MCP server and unknown fields and assigns a new id without asking', async () => {
    const raw = { ...importedModule(), mcp: { url: 'internal:fs' }, retiredField: true }
    const module = await prepareImportedModule(raw)
    expect(module).not.toBeNull()
    expect(module).not.toHaveProperty('mcp')
    expect(module).not.toHaveProperty('retiredField')
    expect(module!.id).not.toBe('source-id')
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it('keeps low-level access only after approval', async () => {
    mocks.confirm.mockResolvedValueOnce(true)
    const module = await prepareImportedModule(importedModule({ lowLevelAccess: true }))
    expect(module?.lowLevelAccess).toBe(true)
  })

  it('saves .risum assets together without buffering the whole file', async () => {
    const assets: RisuModule['assets'] = [
      ['first', '', 'png'],
      ['second', '', 'png'],
    ]
    const images = [Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5)]
    const file = new File([risum(importedModule({ assets }), ...images)], 'test.risum')
    const readAll = vi.spyOn(file, 'arrayBuffer')
    const module = await readModule(file)
    const keys = module.assets.map(asset => asset[1])
    expect(new Set(keys).size).toBe(2)
    expect(mocks.saveCardAssets).toHaveBeenCalledExactlyOnceWith(images.map((value, i) => ({ key: keys[i], value })))
    expect(readAll).not.toHaveBeenCalled()
  })

  it('saves no assets from a truncated .risum', async () => {
    const bytes = risum(importedModule({ assets: [['image', '', 'png']] }), Uint8Array.of(1, 2, 3))
    expect(await readModule(bytes.subarray(0, -2))).toBeNull()
    expect(mocks.saveCardAssets).not.toHaveBeenCalled()
  })

  it('cancels a declined .risum import before saving its assets', async () => {
    mocks.confirm.mockResolvedValueOnce(false)
    const file = risum(importedModule({ lowLevelAccess: true, assets: [['image', '', 'png']] }), Uint8Array.of(1, 2, 3))
    expect(await readModule(file, prepareImportedModule)).toBeNull()
    expect(mocks.saveCardAssets).not.toHaveBeenCalled()
  })
})
