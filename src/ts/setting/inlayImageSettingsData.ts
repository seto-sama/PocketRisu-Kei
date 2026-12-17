import InlayCompressButton from 'src/lib/Setting/Pages/Advanced/InlayCompressButton.svelte'
import { settingGroup } from './boundSetting'
import type { SettingItem } from './types'

const setting = settingGroup('inlay')
export const inlayImageSettingsItems: SettingItem[] = [
  setting('check', 'inlayImageCompression', { id: 'inlay.compression' }),
  setting('select', 'inlayImageSize', {
    id: 'inlay.size',
    condition: ({ db }) => db.inlayImageCompression,
    options: {
      selectOptions: [
        { value: '1k', label: '1K' },
        { value: '2k', label: '2K' },
        { value: '4k', label: '4K' },
        { value: 'original', labelKey: 'originalSize' },
      ],
    },
  }),
  setting('select', 'inlayImageFormat', {
    id: 'inlay.format',
    condition: ({ db }) => db.inlayImageCompression,
    options: {
      selectOptions: [
        { value: 'webp', label: 'WebP' },
        { value: 'png', label: 'PNG' },
      ],
    },
  }),
  setting('check', 'inlayImageLossy', {
    id: 'inlay.lossy',
    condition: ({ db }) => db.inlayImageCompression && db.inlayImageFormat === 'webp',
  }),
  setting('slider', 'inlayImageQuality', {
    id: 'inlay.quality',
    condition: ({ db }) => db.inlayImageCompression && db.inlayImageFormat === 'webp' && db.inlayImageLossy,
    options: {
      min: 0.01,
      max: 1,
      step: 0.01,
      fixed: 2,
    },
  }),
  {
    id: 'inlay.compress',
    type: 'custom',
    component: InlayCompressButton,
    labelKey: 'inlayCompressAll',
    helpKey: 'inlayCompressAllDesc',
    condition: ({ db }) => db.inlayImageCompression,
  },
]
