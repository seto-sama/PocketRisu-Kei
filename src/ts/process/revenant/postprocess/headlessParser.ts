import type { RisuModule } from '../../modules.ts'
import { getChatBoundPersona } from '../../../chatBindingState.ts'
import { pocketKeiVer } from '../../../version.ts'
import { calculateExpression } from '../../calculate.ts'
import { resolveChatVar, setChatVarOf } from '../../../parser/chatVarCore.ts'
import { dateTimeFormat, makeArray, parseArray, parseDict } from '../../../parser/cbsCore.ts'
import { createChatScopedCbs } from '../../../parser/cbsScoped.ts'
import type { GenerationModelMetadata, GenerationModelMode } from '../../models/modelString.ts'
import { modelPresetSupportsPrefill } from '../../../preset/adapter/openaiCompatible.ts'
import type { ModelPreset, RegistryTokenizer } from '../../../preset/types.ts'
import type { Chat, Database, RisuPersona } from '../../../storage/database.svelte.ts'
import { pickHashRand } from '../../../util/hashRand.ts'
import { parseKeyValue } from '../../../util/keyValue.ts'
import type { RevenantPostprocessRecipe } from '../types.ts'

// Match browser variable lookup so server rendering and Lua resolve the same values.
export function revenantChatVariable(recipe: RevenantPostprocessRecipe, chat: Chat, key: string, unset = ''): string {
  const defaults = () =>
    parseKeyValue(recipe.character.defaultVariables).concat(parseKeyValue(recipe.database.templateDefaultVariables))
  return resolveChatVar(chat, key, defaults, unset)
}

export function revenantGlobalVariable(recipe: RevenantPostprocessRecipe, key: string, unset = ''): string {
  return recipe.database.globalChatVariables?.[key] ?? unset
}

export function revenantBoundPersona(recipe: RevenantPostprocessRecipe, chat: Chat): RisuPersona | null {
  const personas = (recipe.database.personas ?? []) as RisuPersona[]
  return getChatBoundPersona({ personas, showPersonaInSidebar: recipe.database.showPersonaInSidebar }, chat)
}

export function createRevenantRenderer(recipe: RevenantPostprocessRecipe, chat: Chat) {
  const { database } = recipe
  const getChatVar = (key: string) => revenantChatVariable(recipe, chat, key)
  const getGlobalChatVar = (key: string) => revenantGlobalVariable(recipe, key)
  const persona = () =>
    revenantBoundPersona(recipe, chat) ??
    (database.personas as RisuPersona[] | undefined)?.[database.selectedPersona ?? 0]
  const modules = recipe.modules as RisuModule[]
  const modelName = (recipe.modelPreset as { name?: unknown } | null)?.name
  return createChatScopedCbs(
    { ...database, selectedPersona: database.selectedPersona ?? 0 } as Database,
    recipe.character,
    chat,
    () => ({
      getUserName: () => persona()?.name ?? database.username ?? 'User',
      getTriggerId: () => null,
      getPersonaPrompt: () => persona()?.personaPrompt ?? database.personaPrompt ?? '',
      makeArray,
      structuredClone,
      parseArray,
      parseDict,
      getChatVar,
      setChatVar: (key, value) => void setChatVarOf(chat, key, value),
      getGlobalChatVar,
      calcString: text => calculateExpression(text, { chat: getChatVar, global: getGlobalChatVar }),
      dateTimeFormat,
      getModules: () => modules,
      getModuleLorebooks: () => modules.flatMap(module => module?.lorebook ?? []),
      pickHashRand,
      getGenerationModelString: () => (typeof modelName === 'string' ? modelName : ''),
      getGenerationModelMetadata: mode => revenantModelMetadata(recipe, mode),
      callInternalFunction: () => '',
      isNodeServer: true,
      isMobile: false,
      pocketKeiVer,
    }),
  )
}

function revenantModelMetadata(recipe: RevenantPostprocessRecipe, mode?: GenerationModelMode): GenerationModelMetadata {
  const rawPreset = mode === 'submodel' ? recipe.auxProviders?.submodel?.modelPreset : recipe.modelPreset
  const preset = rawPreset as {
    id?: unknown
    name?: unknown
    tokenizerOverride?: unknown
    profileSnapshot?: {
      adapterKind?: unknown
      providerBaseId?: unknown
      modelId?: unknown
      recommendedTokenizer?: unknown
    }
  } | null
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  const name = text(preset?.name)
  return {
    presetId: text(preset?.id),
    name,
    shortName: name,
    internalId: text(preset?.profileSnapshot?.modelId),
    format: text(preset?.profileSnapshot?.adapterKind),
    provider: text(preset?.profileSnapshot?.providerBaseId),
    tokenizer: (text(preset?.tokenizerOverride) ||
      text(preset?.profileSnapshot?.recommendedTokenizer) ||
      'tik') as RegistryTokenizer,
    supportsPrefill: preset?.profileSnapshot ? modelPresetSupportsPrefill(rawPreset as ModelPreset) : false,
    streaming: false,
    vision: false,
    audioInput: false,
    videoInput: false,
  }
}
