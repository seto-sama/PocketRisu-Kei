import { notifyError } from 'src/ts/alert.svelte'
import { isDebugEnabled } from 'src/ts/debug'
import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { Buffer } from 'buffer'
import { getDatabase } from 'src/ts/storage/database.svelte'
import { ensureMessageId } from 'src/ts/storage/messageIdentity'
import { selIdState } from 'src/ts/stores.svelte'
import { chatProcessState, sendChat } from '../index.svelte'
import { downloadFile } from 'src/ts/globalApi.svelte'
import { rankBySimilarity } from '../memory/similarity'
import { BufferToText, selectMultipleFile } from 'src/ts/util'
import { inlayExtensions, postInlayAsset } from './inlays'

const FILE_CONTEXT_CHUNKS = 7

async function sendPofile(file: string) {
  let result = ''
  let msgId = ''
  let note = ''
  let speaker = ''
  let parseMode = 0
  const db = getDatabase()
  let currentChar = db.characters[selIdState.selId]
  let currentChat = currentChar.chats[getChatPage(currentChar)]
  const lines = file.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (isDebugEnabled()) console.debug(i)
    const line = lines[i]
    if (line === '') {
      if (msgId === '') {
        result += '\n'
        continue
      }
      let text = msgId
      if (speaker !== '') text = `Speaker: ${speaker}\n${text}`
      if (note !== '') text = `Note: ${note}\n${text}`
      currentChat.message.push(ensureMessageId({ role: 'user', data: text }))
      currentChar.chats[getChatPage(currentChar)] = currentChat
      db.characters[selIdState.selId] = currentChar
      chatProcessState.busy = false
      await sendChat(-1)
      currentChar = db.characters[selIdState.selId]
      currentChat = currentChar.chats[getChatPage(currentChar)]
      const res = currentChat.message[currentChat.message.length - 1]
      const msgStr = res.data
        .split('\n')
        .filter(a => {
          return a !== ''
        })
        .map(str => {
          return `"${str.replaceAll('"', '\\"')}"`
        })
        .join('\n')
      result += `msgstr ""\n${msgStr}\n\n`
      note = ''
      speaker = ''
      msgId = ''
      await downloadFile('translated.po', result)
      continue
    }
    if (line.startsWith('#. Note =')) {
      note = line.replace('#. Notes =', '').trim()
      continue
    }
    if (line.startsWith('#. Speaker =')) {
      speaker = line.replace('#. Speaker =', '').trim()
      continue
    }
    if (line.startsWith('msgid')) {
      parseMode = 0
      msgId = line.replace('msgid ', '').trim().replaceAll('\\"', '♠#').replaceAll('"', '').replaceAll('♠#', '\\"')
      if (msgId === '') parseMode = 1
      result += line + '\n'
      continue
    }
    if (parseMode === 1 && line.startsWith('"') && line.endsWith('"')) {
      msgId += line.substring(1, line.length - 1).replaceAll('\\"', '"')
      result += line + '\n'
      continue
    }
    if (line.startsWith('msgstr')) {
      if (msgId === '') {
        result += line + '\n'
        parseMode = 0
      } else {
        parseMode = 2
      }
      continue
    }
    if (parseMode === 2 && line.startsWith('"') && line.endsWith('"')) continue
    result += line + '\n'
  }
  await downloadFile('translated.po', result)
}

async function buildFileContext(texts: string[], query: string): Promise<string> {
  const result = await rankBySimilarity(query, texts)
  const message = result
    .slice(0, FILE_CONTEXT_CHUNKS)
    .map(text => `\n${text}`)
    .join('')
  if (isDebugEnabled()) console.debug(message)
  return Buffer.from(`<File>\n${message}\n</File>\n`).toString('base64')
}

type postFileResult = { type: 'asset'; data: string } | { type: 'void' } | { type: 'text'; data: string; name: string }

export async function postChatFile(query: string | { name: string; data: Uint8Array }): Promise<postFileResult[]> {
  const files = typeof query === 'string' ? await selectMultipleFile([...inlayExtensions, 'po', 'txt']) : [query]
  if (!files) return null
  const xquery = typeof query === 'string' ? query : ''
  const results: postFileResult[] = []
  for (const file of files) {
    const ext = file.name.split('.').at(-1).toLowerCase()
    if (ext === 'po' || ext === 'xml' || ext === 'txt') {
      const text = BufferToText(file.data)
      if (ext === 'po') {
        await sendPofile(text)
        results.push({ type: 'void' })
        continue
      }
      const chunks =
        ext === 'xml'
          ? Array.from(new DOMParser().parseFromString(text, 'text/xml').getElementsByTagName('*'), n => n.textContent)
          : text.split('\n').filter(line => line !== '')
      results.push({ type: 'text', data: await buildFileContext(chunks, xquery), name: file.name })
      continue
    }
    try {
      const data = await postInlayAsset(file)
      if (data) results.push({ data, type: 'asset' })
    } catch (error) {
      notifyError(error, { description: file.name, source: 'postChatFile' })
    }
  }
  return results
}
