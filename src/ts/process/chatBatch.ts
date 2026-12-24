import { getCurrentCharacter, getCurrentChat } from '../storage/database.svelte'
import type { ChatWorkingCopyTarget } from '../storage/chatWorkingCopy'
import { ensureMessageId } from '../storage/messageIdentity'
import { resolveTriggerOrigin } from './triggerOrigin'
import { chatProcessState, sendChat } from './index.svelte'

export async function sendChatBatch(
  messages: readonly string[],
  { clear = false, target }: { clear?: boolean; target?: ChatWorkingCopyTarget } = {},
): Promise<void> {
  target ??= { characterId: getCurrentCharacter()?.chaId, chatId: getCurrentChat()?.id }
  if (!target.characterId || !target.chatId) return
  const generationTarget = { characterId: target.characterId, roomId: target.chatId }
  for (const text of messages) {
    if (chatProcessState.busy) return
    const chat = resolveTriggerOrigin(target)?.chat
    if (!chat || chat._placeholder) return
    try {
      if (clear) chat.message = []
      chat.message.push(ensureMessageId({ role: 'user', data: text }))
      if (!(await sendChat(-1, { generationTarget }))) return
    } finally {
      chatProcessState.busy = false
    }
  }
}
