import { convertCharbook } from '../characterCards'
import { convertCharacterToModule } from '../interchangeability'
import { readPromptPresetFiles } from '../preset/presetFiles'
import { decodeModule } from '../process/modules'
import { CharXImporter } from '../process/processzip'

type PackageType = 'character' | 'module' | 'preset'

// Reads a package for the model without importing it or saving its assets.
export async function readPackageText(type: PackageType, file: File): Promise<string> {
  let content: object
  if (/\.charx$/i.test(file.name)) content = await readCharX(type, file)
  else if (type === 'module') content = (await decodeModule(file)).module
  else {
    const data = new Uint8Array(await file.arrayBuffer())
    content = await readPromptPresetFiles([{ name: file.name, data }])
  }
  return JSON.stringify({ ...content, assets: undefined, icon: undefined, image: undefined })
}

async function readCharX(type: PackageType, file: File) {
  const importer = new CharXImporter()
  importer.saveAssets = false
  await importer.parse(file)
  const { character_book: book, ...card } = JSON.parse(importer.cardData).data
  // As on import, the embedded module holds the scripts and its lorebook replaces the card's.
  const { regex, trigger, lorebook } = importer.moduleData ? (await decodeModule(importer.moduleData)).module : {}
  const entries = lorebook ?? (book && convertCharbook(book).lorebook)
  if (type === 'character') return { ...card, regex, trigger, character_book: { ...book, entries } }
  const risuai = card.extensions?.risuai ?? {}
  const module = convertCharacterToModule({
    name: card.name,
    creatorNotes: card.creator_notes,
    desc: card.description,
    firstMessage: card.first_mes,
    alternateGreetings: card.alternate_greetings,
    replaceGlobalNote: card.post_history_instructions,
    globalLore: entries,
    loreExt: book?.extensions,
    customscript: regex ?? risuai.customScripts,
    triggerscript: trigger ?? risuai.triggerscript,
    lowLevelAccess: risuai.lowLevelAccess,
    hideChatIcon: risuai.hideChatIcon,
    backgroundHTML: risuai.backgroundHTML,
    moduleNamespace: risuai.moduleNamespace,
    customModuleToggle: risuai.toggles,
  })
  return { ...module, id: undefined }
}
