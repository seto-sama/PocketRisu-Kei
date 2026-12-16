import { getInlayAsset } from './files/inlays'
import type { MultiModal, OpenAIChat } from './index.svelte'
import { extractLuaLlmInlays } from './luaLlmCore'

/** Moves inlay markers in a Lua LLM prompt into each message's multimodal attachments. */
export async function attachLuaLlmMultimodals(prompt: OpenAIChat[]): Promise<void> {
    for (const message of prompt) {
        const normalized = extractLuaLlmInlays({
            role: message.role === 'system' || message.role === 'user' ? message.role : 'assistant',
            content: String(message.content ?? ''),
        })
        message.content = normalized.content
        const multimodals: MultiModal[] = await Promise.all(
            normalized.inlayIds.map(async id => {
                const asset = await getInlayAsset(id)
                return { type: asset?.type, base64: asset?.data, width: asset?.width, height: asset?.height }
            }),
        )
        message.multimodals = multimodals.length > 0 ? multimodals : undefined
    }
}
