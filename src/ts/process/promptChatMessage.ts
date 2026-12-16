import { Buffer } from 'buffer'
import { createEntityId } from 'src/ts/id'
import { readImage } from '../globalApi.svelte'
import type { character, Message } from '../storage/database.svelte'
import { getMessagePromptIdentity } from '../storage/messageIdentity'
import { getInlayAsset } from './files/inlays'
import type { MultiModal, OpenAIChat } from './index.svelte'
import { extractLuaLlmInlays } from './luaLlmCore'
import { getModuleAssets } from './modules'
import { processScriptFull, risuChatParser } from './scripts'

/** Renders one chat log message for the prompt, moving inlays, asset prompts and thoughts out of its text. */
export async function buildChatPromptMessage(
    msg: Message,
    index: number,
    char: character,
    vision: boolean,
): Promise<OpenAIChat> {
    const rendered = await processScriptFull(
        char,
        risuChatParser(msg.data, { chara: char, role: msg.role }),
        'editprocess',
        index,
        { chatRole: msg.role },
    )
    if (!msg.chatId) msg.chatId = createEntityId()

    // Character messages show their display inlays; only inlayeddata is sent to the model.
    const inlays = extractLuaLlmInlays({ role: msg.role === 'char' ? 'assistant' : 'user', content: rendered.data })
    const multimodals: MultiModal[] = []
    for (const id of inlays.inlayIds) {
        const inlay = await getInlayAsset(id)
        if (inlay?.type === 'image' && vision) {
            multimodals.push({ type: 'image', base64: inlay.data, width: inlay.width, height: inlay.height })
        }
        if ((inlay?.type === 'video' || inlay?.type === 'audio') && multimodals.length === 0) {
            multimodals.push({ type: inlay.type, base64: inlay.data })
        }
    }

    const thoughts: string[] = []
    const assetReads: Promise<void>[] = []
    const content = inlays.content
        .replace(/<Thoughts>(.+)<\/Thoughts>/gms, (_match, thought: string) => {
            thoughts.push(thought)
            return ''
        })
        .replace(/\{\{asset_?prompt::(.+?)\}\}/gimsu, (_match, name: string) => {
            const asset = (char.additionalAssets ?? [])
                .concat(getModuleAssets())
                .find(([assetName]) => assetName === name)
            const uri = asset ? asset[1] : name === 'icon' ? (char.image ?? '') : undefined
            if (uri !== undefined) {
                assetReads.push(
                    readImage(uri).then(data => {
                        multimodals.push({
                            type: 'image',
                            base64: `data:image/png;base64,${Buffer.from(data).toString('base64')}`,
                        })
                    }),
                )
            }
            return ''
        })
    await Promise.all(assetReads)

    return {
        role: msg.role === 'user' ? 'user' : 'assistant',
        content,
        ...getMessagePromptIdentity(msg),
        attr: [],
        ...(multimodals.length > 0 && { multimodals }),
        thoughts,
    }
}
