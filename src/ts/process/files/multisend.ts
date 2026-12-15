import { notifyError } from 'src/ts/alert.svelte'
import { isDebugEnabled } from 'src/ts/debug'
import { getChatPage } from 'src/ts/storage/chatSelection.svelte'
import { Buffer } from 'buffer'
import { getDatabase } from 'src/ts/storage/database.svelte'
import { ensureMessageId } from 'src/ts/storage/messageIdentity'
import { selIdState } from 'src/ts/stores.svelte'
import { chatProcessState, sendChat } from '../index.svelte'
import { downloadFile } from 'src/ts/globalApi.svelte'
import { HypaProcesser } from '../memory/hypamemory'
import { BufferToText as BufferToText, selectMultipleFile } from 'src/ts/util'
import { postInlayAsset } from './inlays'

type sendFileArg = {
    file: string
    query: string
}

const FILE_CONTEXT_CHUNKS = 7

async function sendPofile(arg: sendFileArg) {
    let result = ''
    let msgId = ''
    let note = ''
    let speaker = ''
    let parseMode = 0
    const db = getDatabase()
    let currentChar = db.characters[selIdState.selId]
    let currentChat = currentChar.chats[getChatPage(currentChar)]
    const lines = arg.file.split('\n')
    for (let i = 0; i < lines.length; i++) {
        if (isDebugEnabled()) {
            console.debug(i)
        }
        const line = lines[i]
        if (line === '') {
            if (msgId === '') {
                result += '\n'
                continue
            }
            let text = msgId
            if (speaker !== '') {
                text = `Speaker: ${speaker}\n${text}`
            }
            if (note !== '') {
                text = `Note: ${note}\n${text}`
            }
            currentChat.message.push(
                ensureMessageId({
                    role: 'user',
                    data: text,
                }),
            )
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
            msgId = line
                .replace('msgid ', '')
                .trim()
                .replaceAll('\\"', '♠#')
                .replaceAll('"', '')
                .replaceAll('♠#', '\\"')
            if (msgId === '') {
                parseMode = 1
            }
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
        if (parseMode === 2 && line.startsWith('"') && line.endsWith('"')) {
            continue
        }
        result += line + '\n'
    }
    await downloadFile('translated.po', result)
}

async function buildFileContext(texts: string[], query: string): Promise<string> {
    const hypa = new HypaProcesser()
    await hypa.addText(texts)
    const result = await hypa.similaritySearch(query)
    const message = result
        .slice(0, FILE_CONTEXT_CHUNKS)
        .map(text => `\n${text}`)
        .join('')
    if (isDebugEnabled()) {
        console.debug(message)
    }
    return Buffer.from(`<File>\n${message}\n</File>\n`).toString('base64')
}

function sendTxtFile(arg: sendFileArg): Promise<string> {
    const lines = arg.file.split('\n').filter(line => line !== '')
    return buildFileContext(lines, arg.query)
}

function sendXMLFile(arg: sendFileArg): Promise<string> {
    const nodeTexts: string[] = []
    const parser = new DOMParser()
    const xmlDoc = parser.parseFromString(arg.file, 'text/xml')
    const nodes = xmlDoc.getElementsByTagName('*')
    for (const node of nodes) {
        nodeTexts.push(node.textContent)
    }
    return buildFileContext(nodeTexts, arg.query)
}

type postFileResult = postFileResultAsset | postFileResultVoid | postFileResultText

type postFileResultAsset = {
    data: string
    type: 'asset'
}

type postFileResultVoid = {
    type: 'void'
}

type postFileResultText = {
    data: string
    type: 'text'
    name: string
}
export async function postChatFile(
    query:
        | string
        | {
              name: string
              data: Uint8Array
          },
): Promise<postFileResult[]> {
    const files =
        typeof query === 'string'
            ? await selectMultipleFile([
                  'jpg',
                  'jpeg',
                  'png',
                  'webp',
                  'gif',
                  'avif',

                  'wav',
                  'mp3',
                  'ogg',
                  'flac',

                  'mp4',
                  'webm',
                  'mpeg',
                  'avi',

                  'po',
                  'txt',
              ])
            : [query]

    if (!files) {
        return null
    }

    const xquery = typeof query === 'string' ? query : ''
    const results: postFileResult[] = []

    for (const file of files) {
        const extention = file.name.split('.').at(-1)
        if (isDebugEnabled()) {
            console.debug(extention)
        }

        switch (extention) {
            case 'po': {
                await sendPofile({
                    file: BufferToText(file.data),
                    query: xquery,
                })
                results.push({
                    type: 'void',
                })
                break
            }
            case 'xml': {
                results.push({
                    type: 'text',
                    data: await sendXMLFile({
                        file: BufferToText(file.data),
                        query: xquery,
                    }),
                    name: file.name,
                })
                break
            }

            case 'jpg':
            case 'jpeg':
            case 'png':
            case 'webp':
            case 'gif':
            case 'avif':
            case 'wav':
            case 'mp3':
            case 'ogg':
            case 'flac':
            case 'mp4':
            case 'webm':
            case 'mpeg':
            case 'avi': {
                try {
                    const data = await postInlayAsset(file)
                    if (data) results.push({ data, type: 'asset' })
                } catch (error) {
                    notifyError(error, { description: file.name, source: 'postChatFile' })
                }
                break
            }
            case 'txt': {
                results.push({
                    type: 'text',
                    data: await sendTxtFile({
                        file: BufferToText(file.data),
                        query: xquery,
                    }),
                    name: file.name,
                })
                break
            }
        }
    }

    return results
}
