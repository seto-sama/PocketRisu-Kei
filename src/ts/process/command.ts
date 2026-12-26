import { isDebugEnabled } from 'src/ts/debug'
import { setMessageContent } from 'src/ts/storage/messageContent'
import { ensureMessageId } from 'src/ts/storage/messageIdentity'
import type { ChatWorkingCopyTarget } from 'src/ts/storage/chatWorkingCopy'
import { normalizeChat } from '../storage/database.svelte'
import { setChatVarOf } from '../parser/chatVarCore'
import { alertInput, alertMd, alertNormal, alertSelect } from '../alert.svelte'
import { sayTTS } from './tts'
import { chatCbsParser } from '../parser/cbsParser'
import { sendChatBatch } from './chatBatch'
import { loadLoreBookV3Prompt } from './lorebook.svelte'
import { resolveTriggerOrigin } from './triggerOrigin'
import { runTrigger } from './triggers'

export async function processMultiCommand(command: string, target: ChatWorkingCopyTarget) {
  let pipe = ''
  const commands: string[] = []
  let lastIndex = 0
  let quoteDepth = false
  for (let i = 0; i < command.length; i++) {
    const char = command[i]
    if (char === '"') {
      quoteDepth = !quoteDepth
    } else if (char === '|' && quoteDepth === false) {
      if (command.startsWith('|||', i)) {
        i += 2
        continue
      }
      commands.push(command.slice(lastIndex, i))
      lastIndex = i + 1
    }
  }
  commands.push(command.slice(lastIndex))
  for (const part of commands) {
    const result = await processCommand(part.trim(), pipe, target)
    if (result === false) return false
    pipe = result
  }
  return pipe
}

async function processCommand(command: string, pipe: string, target: ChatWorkingCopyTarget): Promise<false | string> {
  const origin = resolveTriggerOrigin(target)
  if (!origin) return false
  const { character: currentChar, chat: currentChat } = origin
  const parse = chatCbsParser(currentChar, currentChat)
  const render = (value: string) => parse(value, { chara: currentChar.type === 'character' ? currentChar : null })
  const { commandName, arg: raw, namedArg } = commandParser(command, pipe)
  const arg = render(raw || pipe)
  for (const key in namedArg) namedArg[key] = render(namedArg[key])
  switch (commandName) {
    case 'input':
      return alertInput(arg)
    case 'echo':
    case 'popup': {
      alertNormal(arg)
      return pipe
    }
    case 'pass':
      return arg
    case 'buttons': {
      if (namedArg.labels) {
        try {
          const JSONLabels = JSON.parse(namedArg.labels)
          if (Array.isArray(JSONLabels)) pipe = await alertSelect(JSONLabels)
        } catch {}
      }
      return pipe
    }
    case 'setinput': {
      return false
    }
    case 'speak': {
      await sayTTS(currentChar, arg)
      return pipe
    }
    case 'send':
    case 'sendas':
      currentChat.message.push(ensureMessageId({ role: commandName === 'send' ? 'user' : 'char', data: arg }))
      return pipe
    case 'comment': {
      // Risu stores comments as a block in the previous message.
      const addition = `<Comment>\n${arg}\n</Comment>`
      const message = currentChat.message[currentChat.message.length - 1]
      setMessageContent(message, message.data + addition)
      return pipe
    }
    case 'cut': {
      if (arg.includes('-')) {
        const [start, end] = arg.split('-')
        currentChat.message = currentChat.message.slice(parseInt(start), parseInt(end))
      } else if (!isNaN(parseInt(arg))) {
        const index = parseInt(arg)
        currentChat.message = currentChat.message.splice(index, 1)
      } else {
        // Risu also accepts a message ID here.
        const id = arg
        currentChat.message = currentChat.message.filter(e => e.chatId !== id)
      }
      return pipe
    }
    case 'del': {
      const size = parseInt(arg)
      if (!isNaN(size)) {
        currentChat.message = currentChat.message.slice(currentChat.message.length - size)
      }
      return pipe
    }
    case 'len': {
      try {
        const parsed = JSON.parse(arg)
        if (Array.isArray(parsed)) pipe = parsed.length.toString()
      } catch {}
      return pipe
    }
    case 'multisend': {
      const messages = arg.split('|||')
      const clear = messages[0].trim() === 'clear'
      if (clear) messages.shift()
      await sendChatBatch(messages, { clear, target })
      return ''
    }
    case 'setvar':
    case 'addvar': {
      const key = namedArg.key
      const value = commandName === 'setvar' ? arg : String(Number(currentChat.scriptstate?.['$' + key]) + Number(arg))
      setChatVarOf(currentChat, key, value)
      return ''
    }
    case 'getvar':
      return currentChat.scriptstate?.['$' + namedArg.key]?.toString() ?? 'null'
    case 'test_lorebook': {
      const p = await loadLoreBookV3Prompt({ character: currentChar, chat: currentChat })
      if (isDebugEnabled()) console.debug(p)
      alertNormal(p.actives.map(e => e.prompt).join('§'))
      return JSON.stringify(p)
    }
    case 'trigger': {
      const result = await runTrigger(currentChar, 'manual', { chat: currentChat, manualName: arg })
      const live = resolveTriggerOrigin(target)
      if (live && result) live.character.chats[live.index] = normalizeChat(result.chat)
      return ''
    }
    case '?': {
      alertMd(`
            # /input [text]
            - Show input dialog
            - Return input text
            - Example: /input Hello World
            # /echo [text]
            - Show alert dialog
            - Return input text
            - Example: /echo Hello World
            # /popup [text]
            - Show alert dialog
            - Return input text
            - Example: /popup Hello World
            # /pass [text]
            - Return input text
            - Example: /pass Hello World
            # /buttons [labels]
            - Show select dialog
            - Return selected label
            - Example: /buttons Yes§No
            # /speak [text]
            - Speak text
            - Example: /speak Hello World
            # /send [text]
            - Send text to chat
            - Example: /send Hello World
            # /sendas [text]
            - Send text to chat as character
            - Example: /sendas Hello World
            # /comment [text]
            - Add comment to chat
            - Example: /comment Hello World
            # /cut [index]
            - Cut chat message
            - Example: /cut 1
            # /del [size]
            - Delete chat message
            - Example: /del 1
            # /len [array]
            - Return length of array
            - Example: /len Hello§World
            # /setvar key=[key] [value]
            - Set variable
            - Example: /setvar key=hello world
            # /addvar key=[key] [value]
            - Add value to variable
            - Example: /addvar key=damage 10
            # /getvar key=[key]
            - Get variable
            - Example: /getvar key=damage
            # /trigger [name]
            - Run trigger
            # /?
            - Show help
            `)
      return 'help'
    }
  }
  return false
}

function commandParser(command: string, pipe: string) {
  if (command.startsWith('/')) command = command.slice(1)
  const sliced = command.split(' ').filter(e => e != '')
  const commandName = sliced[0]
  const argArray: string[] = []
  const namedArg: { [key: string]: string } = {}
  for (let i = 1; i < sliced.length; i++) {
    if (sliced[i].includes('=')) {
      const [key, value] = sliced[i].split('=')
      namedArg[key] = value
    } else {
      argArray.push(sliced[i])
    }
  }
  const arg = argArray
    .join(' ')
    .replace('{{pipe}}', pipe) //STScript compatibility
    .replace('{{slot}}', pipe) //Risu default
  return { commandName, arg, namedArg }
}
