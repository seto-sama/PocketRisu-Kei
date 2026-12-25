import { createEntityId } from './id'
import type { RisuModule } from './process/modules.ts'
import type { character } from './storage/database.svelte.js'
import { createBlankChar } from 'src/ts/blankCharacter'

export function convertModuleToCharacter(m: RisuModule): character {
  const char = createBlankChar()
  if (m.mcp) throw new Error('MCP modules are not supported for character conversion.')
  char.name = m.name
  char.creatorNotes = m.description
  char.customscript = m.regex || []
  char.triggerscript = m.trigger || []
  char.lowLevelAccess = m.lowLevelAccess || false
  char.hideChatIcon = m.hideIcon || false
  char.backgroundHTML = m.backgroundEmbedding || ''
  char.additionalAssets = m.assets || []
  char.moduleNamespace = m.namespace
  char.loreExt = { risu_imageTagBundleLorebookId: m.imageTagBundleLorebookId }
  char.customModuleToggle = m.customModuleToggle || ''
  char.image = m.icon || ''
  char.globalLore = (m.lorebook ?? []).filter(lore => {
    if (lore.content.startsWith('@@indicator replace_global_note') || lore.content.startsWith('@@indicator phi')) {
      // Backward compatibility: older modules used the `phi` marker.
      char.replaceGlobalNote = lore.content.replace(/^@@indicator\s+(?:replace_global_note|phi)/, '').trim()
    } else if (lore.content.startsWith('@@indicator character_desc')) {
      char.desc = lore.content.replace('@@indicator character_desc', '').trim()
    } else if (lore.content.startsWith('@@indicator character_first_message')) {
      const firstMsgContent = lore.content.replace('@@indicator character_first_message', '').trim()
      const fmMatch = firstMsgContent.match(/<FM>([\s\S]*?)<\/FM>/)
      if (fmMatch) char.firstMessage = fmMatch[1].trim()
      char.alternateGreetings = Array.from(firstMsgContent.matchAll(/<FM_alt>([\s\S]*?)<\/FM_alt>/g), m => m[1].trim())
    } else return true
    return false
  })
  return structuredClone(char)
}

export function convertCharacterToModule(c: Pick<character, 'name' | 'creatorNotes'> & Partial<character>): RisuModule {
  const mod: RisuModule = {
    name: c.name,
    description: c.creatorNotes,
    lorebook: [...(c.globalLore ?? [])],
    regex: c.customscript,
    trigger: c.triggerscript,
    lowLevelAccess: c.lowLevelAccess,
    hideIcon: c.hideChatIcon,
    backgroundEmbedding: c.backgroundHTML,
    assets: c.additionalAssets,
    namespace: c.moduleNamespace,
    imageTagBundleLorebookId: c.loreExt?.risu_imageTagBundleLorebookId,
    customModuleToggle: c.customModuleToggle,
    id: createEntityId(),
    icon: c.image,
  }
  const addIndicator = (key: string, content: string, comment: string, alwaysActive = true) =>
    mod.lorebook.push({
      key: '',
      secondkey: '',
      insertorder: 0,
      comment,
      content: `@@indicator ${key}\n\n${content}`,
      mode: 'constant',
      alwaysActive,
      selective: false,
    })
  if (c.desc) addIndicator('character_desc', c.desc, 'From Character Description')
  if (c.firstMessage || c.alternateGreetings?.length) {
    const firstMessages =
      `<FM>\n${c.firstMessage ?? ''}\n</FM>` +
      (c.alternateGreetings ?? []).map(greeting => `\n<FM_alt>\n${greeting}\n</FM_alt>`).join('')
    addIndicator('character_first_message', firstMessages, 'From First Messages', false)
  }
  if (c.replaceGlobalNote) addIndicator('replace_global_note', c.replaceGlobalNote, 'From Global Note Replacement')
  return structuredClone(mod)
}
