import type { Chat, customscript } from '../storage/database.svelte.ts'
import { setMessageContent } from '../storage/messageContent.ts'
import { selectedFirstMessage } from './selectedFirstMessage.ts'

// Shared with the server postprocess pipeline so both apply scripts identically.

export const activeRegexScriptTypes = ['editinput', 'editoutput', 'editprocess', 'editdisplay', 'edittrans'] as const
export type ScriptMode = 'editinput' | 'editoutput' | 'editprocess' | 'editdisplay'
export type RegexScriptEnv = {
  chatID: number
  parse: (text: string) => string
  getTarget: () => { chat: Chat; character: { firstMessage: string; alternateGreetings: string[] } } | undefined
  onError: (error: unknown) => void
}
const dreg = /{{data}}/g

export function parseRegexScript(script: customscript) {
  const actions: string[] = []
  let order = 0
  let flag = script.ableFlag ? script.flag : ''
  if (flag?.includes('<')) {
    flag = flag.replace(/<(.+?)>/g, (_, group: string) => {
      for (const item of group.split(',')) {
        const action = item.trim()
        if (action.startsWith('order ')) order = parseInt(action.substring(6))
        else actions.push(action)
      }
      return ''
    })
  }
  flag ||= 'g'
  const moveTop = script.out?.startsWith('@@move_top') || actions.includes('move_top')
  const move = moveTop || script.out?.startsWith('@@move_bottom') || actions.includes('move_bottom')
  if (move) flag = flag.replace('g', '')
  flag = [...new Set(flag.replace(/[^dgimsuvy]/g, ''))].join('') || 'u'
  return { script, order, actions, flag, move, moveTop }
}

export function parseScriptCBS(text: string, parse: RegexScriptEnv['parse']): string {
  for (let pass = 0; pass < 5; pass++) {
    const next = parse(text)
    if (next === text || (!next.includes('{') && !next.includes('<'))) return next
    text = next
  }
  return text
}

export function applyRegexScripts(
  data: string,
  scripts: customscript[],
  mode: ScriptMode,
  env: RegexScriptEnv,
): string {
  const { chatID, parse } = env

  function executeScript({ script, actions, flag, move, moveTop }: ReturnType<typeof parseRegexScript>) {
    if (script.in === '') return
    if (script.type === mode) {
      const outScript2 = script.out.replaceAll('$n', '\n')
      let outScript = outScript2.replace(dreg, '$&')
      if (outScript.endsWith('>') && !actions.includes('no_end_nl')) outScript += '\n'
      let input = script.in
      if (actions.includes('cbs')) input = parse(input)
      const reg = new RegExp(input, flag)
      if (outScript.startsWith('@@') || actions.length > 0) {
        if (reg.test(data)) {
          if (outScript.startsWith('@@emo ')) {
            // Legacy emotion-display directive; kept as a no-op so it never leaks into text.
          } else if ((outScript.startsWith('@@inject') || actions.includes('inject')) && chatID !== -1) {
            const target = mode === 'editdisplay' ? undefined : env.getTarget()?.chat?.message?.[chatID]
            if (target) setMessageContent(target, data)
            data = data.replace(reg, '')
          } else if (move) {
            const isGlobal = flag.includes('g')
            const matchAll = isGlobal ? data.matchAll(reg) : [data.match(reg)]
            data = data.replace(reg, '')
            for (const matched of matchAll) {
              if (matched) {
                const inData = matched[0]
                const out = outScript
                  .replace('@@move_top ', '')
                  .replace('@@move_bottom ', '')
                  .replace(/(?<!\$)\$[0-9]+/g, v => {
                    const index = parseInt(v.substring(1))
                    if (index < matched.length) return matched[index]
                    return v
                  })
                  .replace(/\$&/g, inData)
                  .replace(/(?<!\$)\$<([^>]+)>/g, v => {
                    const groupName = parseInt(v.substring(2, v.length - 1))
                    if (matched.groups && matched.groups[groupName]) return matched.groups[groupName]
                    return v
                  })
                if (moveTop) {
                  data = out + '\n' + data
                } else {
                  data = data + '\n' + out
                }
              }
            }
          } else {
            data = data.replace(reg, outScript)
          }
        } else {
          if ((outScript.startsWith('@@repeat_back') || actions.includes('repeat_back')) && chatID !== -1) {
            const v = outScript.split(' ', 2)[1]
            const { chat, character } = env.getTarget()
            let lastChat = selectedFirstMessage(character, chat.fmIndex)
            let pointer = chatID - 1
            while (pointer >= 0) {
              if (chat.message[pointer].role === chat.message[chatID].role) {
                lastChat = chat.message[pointer].data
                break
              }
              pointer--
            }
            const r = lastChat.match(reg)
            if (!v) {
              data = data + r[0]
            } else if (r[0]) {
              switch (v) {
                case 'end':
                  data = data + r[0]
                  break
                case 'start':
                  data = r[0] + data
                  break
                case 'end_nl':
                  data = data + '\n' + r[0]
                  break
                case 'start_nl':
                  data = r[0] + '\n' + data
                  break
              }
            }
          }
        }
      } else {
        data = data.replace(reg, outScript)
      }
    }
  }
  const parsedScripts = scripts.map(parseRegexScript)
  if (parsedScripts.some(item => item.order)) parsedScripts.sort((a, b) => b.order - a.order)
  for (const script of parsedScripts) {
    try {
      const before = data
      executeScript(script)
      if (data !== before) data = parseScriptCBS(data, parse)
    } catch (error) {
      env.onError(error)
    }
  }
  return data
}
