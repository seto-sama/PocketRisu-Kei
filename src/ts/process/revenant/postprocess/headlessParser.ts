import type { RisuModule } from '../../modules.ts'
import { getChatBoundPersona } from '../../../chatBindingState.ts'
import { pocketKeiVer } from '../../../version.ts'
import { registerCBSMatchers, type RegisterCallback } from '../../../cbs.ts'
import { calculateExpression } from '../../calculate.ts'
import {
    dateTimeFormat,
    makeArray,
    parseArray,
    parseCbs,
    parseDict,
    type CbsParserArg,
    type CbsParserEnv,
} from '../../../parser/cbsCore.ts'
import { modelPresetSupportsPrefill } from '../../../preset/adapter/openaiCompatible.ts'
import type { ModelPreset, RegistryTokenizer } from '../../../preset/types.ts'
import type { Chat, character, Database, RisuPersona } from '../../../storage/database.svelte.ts'
import { pickHashRand } from '../../../util/hashRand.ts'
import { parseKeyValue } from '../../../util/keyValue.ts'
import type { RevenantPostprocessRecipe } from '../types.ts'

type TemplateState = {
    recipe: RevenantPostprocessRecipe
    character: character
    chat: Chat
    database: RevenantPostprocessRecipe['database'] & { characters: character[] }
}

// Match browser variable lookup so server rendering and Lua resolve the same values.
export function revenantChatVariable(recipe: RevenantPostprocessRecipe, chat: Chat, key: string): string {
    const value = chat.scriptstate?.[`$${key}`]
    if (value !== undefined && value !== null) return value.toString()
    const defaults = parseKeyValue(recipe.character.defaultVariables).concat(
        parseKeyValue(recipe.database.templateDefaultVariables),
    )
    return defaults.find(entry => entry[0] === key)?.[1] ?? ''
}

export function revenantGlobalVariable(recipe: RevenantPostprocessRecipe, key: string): string {
    return recipe.database.globalChatVariables?.[key] ?? ''
}

const chatVariable = (state: TemplateState, key: string) => revenantChatVariable(state.recipe, state.chat, key)
const globalChatVariable = (state: TemplateState, key: string) => revenantGlobalVariable(state.recipe, key)

function setChatVariable(state: TemplateState, key: string, value: string): void {
    state.chat.scriptstate ??= {}
    state.chat.scriptstate[`$${key}`] = value
}

function calculateTemplate(state: TemplateState, text: string): number {
    return calculateExpression(text, {
        chat: key => chatVariable(state, key),
        global: key => globalChatVariable(state, key),
    })
}

function selectedPersona(state: TemplateState): RisuPersona | undefined {
    const personas = (state.recipe.database.personas ?? []) as RisuPersona[]
    return (
        getChatBoundPersona(
            {
                personas,
                showPersonaInSidebar: state.recipe.database.showPersonaInSidebar,
            },
            state.chat,
        ) ?? personas[state.recipe.database.selectedPersona ?? 0]
    )
}

export function createRevenantRenderer(recipe: RevenantPostprocessRecipe, chat: Chat) {
    // CBS only reads these, so shallow copies suffice.
    const character = { ...recipe.character, chats: [chat] }
    const database = {
        ...recipe.database,
        characters: [character],
        selectedPersona: recipe.database.selectedPersona ?? 0,
    }
    const state: TemplateState = {
        recipe,
        character,
        chat,
        database,
    }
    const matchers = new Map<string, RegisterCallback>()
    const env: CbsParserEnv = {
        matchers,
        ensureMatchers() {
            if (!matchers.size) registerTemplateMatchers(state, env, render)
        },
        calcString: text => calculateTemplate(state, text),
        getChatVar: key => chatVariable(state, key),
        getGlobalChatVar: key => globalChatVariable(state, key),
        getDatabase: () => state.database as Database,
        getSelectedCharacter: () => state.character,
    }
    function render(input: string, arg: CbsParserArg = {}) {
        return parseCbs(input, arg, env)
    }
    return render
}

function registerTemplateMatchers(
    state: TemplateState,
    env: CbsParserEnv,
    render: (text: string, arg: CbsParserArg) => string,
) {
    const { recipe } = state
    const persona = () => selectedPersona(state)
    registerCBSMatchers(env.matchers, {
        getDatabase: env.getDatabase,
        getChatPage: () => 0,
        getUserName: () => persona()?.name ?? recipe.database.username ?? 'User',
        getTriggerId: () => null,
        getPersonaPrompt: () => persona()?.personaPrompt ?? recipe.database.personaPrompt ?? '',
        risuChatParser: render,
        makeArray,
        structuredClone: value => structuredClone(value),
        parseArray,
        parseDict,
        getChatVar: env.getChatVar,
        setChatVar: (key, value) => setChatVariable(state, key, value),
        getGlobalChatVar: env.getGlobalChatVar,
        calcString: env.calcString,
        dateTimeFormat,
        getModules: () => recipe.modules as RisuModule[],
        getModuleLorebooks: () => (recipe.modules as RisuModule[]).flatMap(module => module?.lorebook ?? []),
        pickHashRand,
        getSelectedCharID: () => 0,
        getGenerationModelString: () => {
            const name = (recipe.modelPreset as { name?: unknown } | null)?.name
            return typeof name === 'string' ? name : ''
        },
        getGenerationModelMetadata: mode => {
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
            const stringValue = (value: unknown) => (typeof value === 'string' ? value : '')
            const name = stringValue(preset?.name)
            return {
                presetId: stringValue(preset?.id),
                name,
                shortName: name,
                internalId: stringValue(preset?.profileSnapshot?.modelId),
                format: stringValue(preset?.profileSnapshot?.adapterKind),
                provider: stringValue(preset?.profileSnapshot?.providerBaseId),
                tokenizer: (stringValue(preset?.tokenizerOverride) ||
                    stringValue(preset?.profileSnapshot?.recommendedTokenizer) ||
                    'tik') as RegistryTokenizer,
                supportsPrefill: preset?.profileSnapshot ? modelPresetSupportsPrefill(rawPreset as ModelPreset) : false,
                streaming: false,
                vision: false,
                audioInput: false,
                videoInput: false,
            }
        },
        callInternalFunction: () => '',
        isNodeServer: true,
        isMobile: false,
        pocketKeiVer,
    })
}
