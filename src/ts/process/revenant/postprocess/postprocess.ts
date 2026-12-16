import { cloneJson } from '../../../../../shared/guardedDelta.mjs'
import type { Chat } from '../../../storage/database.svelte.ts'
import { applyRegexScripts } from '../../regexScriptCore.ts'
import { createRevenantRenderer } from './headlessParser.ts'
import type { RevenantPostprocessRecipe } from '../types.ts'

export interface RevenantOutputTransformResult {
    text: string
    chat: Chat
    errors: string[]
}

export function runRevenantOutputTransform(
    content: string,
    recipe: RevenantPostprocessRecipe,
    sourceChat: Chat = recipe.chat,
): RevenantOutputTransformResult {
    const chat: Chat = cloneJson(sourceChat)
    const chatID = chat.message.findIndex(message => message?.chatId === recipe.messageChatId)
    // Rendering mutates `chat` in place, so variable writes carry across scripts.
    const render = createRevenantRenderer(recipe, chat)
    const parse = (text: string) => render(text, { chatID })
    const errors: string[] = []
    const scripts = [
        ...(recipe.database.presetRegex ?? []),
        ...(recipe.character.customscript ?? []),
        ...(recipe.moduleRegexScripts ?? []),
    ]
    const text = applyRegexScripts(parse(content), scripts, 'editoutput', {
        chatID,
        parse,
        getTarget: () => ({ chat, character: recipe.character }),
        onError: error => errors.push(error instanceof Error ? error.message : String(error)),
    })
    return { text, chat, errors }
}
