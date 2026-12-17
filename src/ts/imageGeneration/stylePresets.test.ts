import { describe, expect, it } from 'vitest'
import {
  IMAGE_STYLE_PRESET_MODULE_NAMESPACE,
  applyImageStylePreset,
  applyImageStylePresetBinding,
  createImageStylePreset,
  parseImageStylePresetContent,
  listImageStylePresets,
  loadImageStylePresets,
} from './stylePresets'

describe('image style presets', () => {
  it('creates compatible module lorebooks', () => {
    const db = { modules: [] }
    const preset = createImageStylePreset(db, '수채화', 'watercolor', 'photo')
    const module = db.modules[0]
    const lorebook = module.lorebook![0]
    expect(module.namespace).toBe(IMAGE_STYLE_PRESET_MODULE_NAMESPACE)
    expect(lorebook).toMatchObject({
      comment: '프리셋 수채화',
      key: '',
      insertorder: 1000,
      alwaysActive: false,
    })
    expect(lorebook.secondkey).toMatch(/^[0-9a-f-]{36}$/)
    expect(listImageStylePresets(db)[0].id).toBe(preset.id)
  })

  it('stores a generation preset binding before Positive without leaking it into prompts', () => {
    const { content } = createImageStylePreset({ modules: [] }, 'Ink', 'ink', 'photo', {
      imageGenerationPresetId: 'bound-id',
    })
    expect(content).toBe('[Binding]\nbound-id\n\n[Positive]\nink\n\n[Negative]\nphoto')
    expect(applyImageStylePreset(content, 'portrait', 'blurry')).toEqual({
      prompt: 'ink,\nportrait',
      negativePrompt: 'photo,\nblurry',
    })
    expect(
      parseImageStylePresetContent('[Positive]\nink\n\n[Negative]\nphoto\n\n[Binding]\nlate-id')
        .imageGenerationPresetId,
    ).toBe('')
  })

  it('selects a bound generation preset by stable UUID and ignores stale bindings', () => {
    const db = {
      imageGenerationPresets: [{ id: 'first' }, { id: 'bound-id' }],
      imageGenerationPresetId: 0,
    }
    expect(applyImageStylePresetBinding(db, '[Binding]\nbound-id\n\n[Positive]\nink\n\n[Negative]\nphoto')).toBe(true)
    expect(db.imageGenerationPresetId).toBe(1)
    expect(applyImageStylePresetBinding(db, '[Binding]\ndeleted-id\n\n[Positive]\nink\n\n[Negative]\nphoto')).toBe(
      false,
    )
    expect(db.imageGenerationPresetId).toBe(1)
  })

  it('ensures a missing secondary key before listing and keeps the preset ID stable', () => {
    const lorebook = {
      key: '',
      secondkey: ' \t ',
      insertorder: 1000,
      comment: '프리셋 Ink',
      content: '[Positive]\nink\n\n[Negative]\n',
      mode: 'normal' as const,
      alwaysActive: false,
      selective: false,
    }
    const module = { id: 'external', name: 'External', description: '', lorebook: [lorebook] }
    const db = { modules: [module] }
    const preset = loadImageStylePresets(db)[0]
    expect(lorebook.secondkey).toMatch(/^[0-9a-f-]{36}$/)
    lorebook.comment = '프리셋 Renamed'
    expect(loadImageStylePresets(db)[0].id).toBe(preset.id)
  })

  it('preserves ordinary lorebooks and secondary keys used by search conditions', () => {
    const db = { modules: [] }
    createImageStylePreset(db, 'Ink', 'ink', '')
    const module = db.modules[0]
    const style = module.lorebook[0]
    const otherLorebooks = [
      { ...style, comment: 'Ordinary lorebook', secondkey: '' },
      { ...style, key: 'trigger', secondkey: '' },
      { ...style, selective: true, secondkey: ' condition ' },
      { ...style, alwaysActive: true, secondkey: '' },
    ]
    const before = structuredClone(otherLorebooks)
    module.lorebook.push(...otherLorebooks)
    loadImageStylePresets(db)
    expect(otherLorebooks).toEqual(before)
  })
})
