import { expect, it } from 'vitest'
import { triggerV2EffectFactories } from 'src/lib/SideBars/Scripts/triggerV2EffectRegistry'
import { languageChinese } from './cn'
import { languageGerman } from './de'
import { languageEnglish } from './en'
import { languageSpanish } from './es'
import { languageKorean } from './ko'
import { languageVietnamese } from './vi'
import { languageChineseTraditional } from './zh-Hant'

it.each([
  ['cn', languageChinese],
  ['de', languageGerman],
  ['en', languageEnglish],
  ['es', languageSpanish],
  ['ko', languageKorean],
  ['vi', languageVietnamese],
  ['zh-Hant', languageChineseTraditional],
])('%s trigger descriptions only show fields their effects have', (_name, { triggerDesc }) => {
  const unknown = Object.entries(triggerV2EffectFactories).flatMap(([type, create]) => {
    const effect = create()
    const description: string = triggerDesc[`${type}Desc` as keyof typeof triggerDesc] ?? ''
    // Same pattern as the trigger list.
    return [...description.matchAll(/{{(.+?)}}/g)]
      .filter(([, field]) => !(field in effect))
      .map(([match]) => `${type}: ${match}`)
  })
  expect(unknown).toEqual([])
})
