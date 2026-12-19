import { registerCBSMatchers, type CBSRegisterArg, type RegisterCallback } from '../cbs.ts'
import type { Chat, character, Database } from '../storage/database.svelte.ts'
import { parseCbs, type CbsParserArg, type CbsParserEnv } from './cbsCore.ts'

function withField<T extends object, K extends keyof T>(target: T, field: K, value: T[K]): T {
  return new Proxy(target, { get: (object, key) => (key === field ? value : Reflect.get(object, key)) })
}

export type ChatScopedCbsDeps = Omit<
  CBSRegisterArg,
  'registerFunction' | 'risuChatParser' | 'getDatabase' | 'getChatPage' | 'getSelectedCharID'
>

// Shows CBS `chat` as the selected chat through live views, so a script's own character edits stay visible.
// getDeps runs on the first CBS tag, so plain text never loads the app modules behind it.
export function createChatScopedCbs(
  database: Database,
  character: character,
  chat: Chat,
  getDeps: () => ChatScopedCbsDeps,
) {
  let deps: ChatScopedCbsDeps | undefined
  const dep = () => (deps ??= getDeps())
  const selected = withField(character, 'chats', [chat])
  const db = withField(database, 'characters', [selected])
  const matchers = new Map<string, RegisterCallback>()
  const env: CbsParserEnv = {
    matchers,
    ensureMatchers() {
      if (matchers.size) return
      registerCBSMatchers(matchers, {
        ...dep(),
        risuChatParser: render,
        getDatabase: () => db,
        getChatPage: () => 0,
        getSelectedCharID: () => 0,
      })
    },
    calcString: text => dep().calcString(text),
    getChatVar: key => dep().getChatVar(key),
    getGlobalChatVar: key => dep().getGlobalChatVar(key),
    getDatabase: () => db,
    getSelectedCharacter: () => selected,
  }
  function render(text: string, arg: CbsParserArg = {}) {
    return parseCbs(text, arg, env)
  }
  return render
}
