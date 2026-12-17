import type { SettingType, SettingProps } from './types'
import type { Component } from 'svelte'
import SettingCheck from 'src/lib/Setting/Wrappers/SettingCheck.svelte'
import SettingText from 'src/lib/Setting/Wrappers/SettingText.svelte'
import SettingNumber from 'src/lib/Setting/Wrappers/SettingNumber.svelte'
import SettingTextarea from 'src/lib/Setting/Wrappers/SettingTextarea.svelte'
import SettingSlider from 'src/lib/Setting/Wrappers/SettingSlider.svelte'
import SettingSelect from 'src/lib/Setting/Wrappers/SettingSelect.svelte'
import SettingRadio from 'src/lib/Setting/Wrappers/SettingRadio.svelte'
import SettingCustom from 'src/lib/Setting/Wrappers/SettingCustom.svelte'

export const settingRegistry: Record<SettingType, Component<SettingProps>> = {
  check: SettingCheck,
  text: SettingText,
  number: SettingNumber,
  textarea: SettingTextarea,
  slider: SettingSlider,
  select: SettingSelect,
  radio: SettingRadio,
  custom: SettingCustom,
}
