import { textResult } from '../internalmcp'
import { pickHashRand } from 'src/ts/util'
import { getCurrentCharacter, type character, type loreBook, type customscript } from 'src/ts/storage/database.svelte'
import { DBState } from 'src/ts/stores.svelte'

export interface RisuAccessArgs {
  id?: string
  name?: string
  count?: number
  offset?: number
  fields?: readonly string[]
  names?: string[]
  data?: Record<string, unknown>
  content?: string
  keys?: string[]
  newName?: string
  alwaysActive?: boolean
  in?: string
  out?: string
  type?: string
  flag?: string
  ableFlag?: boolean
  code?: string
  assetName?: string
}

export function getCharacter(id: string): character {
  return id ? DBState.db.characters.find(c => c.chaId === id || c.name === id) : getCurrentCharacter()
}

export function characterNotFound(id: string) {
  return textResult(`Error: Character with ID ${id} not found.`)
}

export function page<T>(items: T[], count: number, offset: number) {
  if (count > 100) count = 100
  if (count < 1) count = 1
  if (offset < 0) offset = 0
  return items.slice(offset, offset + count)
}

export function loreName(entry: loreBook) {
  return entry.comment || 'Unnamed ' + pickHashRand(5515, entry.content)
}

export function listLorebooks(entries: loreBook[], count: number, offset: number) {
  const result = page(entries, count, offset).map(entry => ({
    alwaysActive: entry.alwaysActive,
    keys: entry.key,
    name: loreName(entry),
  }))
  return textResult(JSON.stringify(result))
}

export function getLorebooks(entries: loreBook[], names: string[]) {
  const matches = entries.filter(entry => names.includes(loreName(entry)))
  if (!matches.length) return textResult(`Error: Lorebook entries with names "${names.join(', ')}" not found.`)
  const result = matches.map(entry => ({
    alwaysActive: entry.alwaysActive,
    content: entry.content,
    keys: entry.key,
    name: loreName(entry),
  }))
  return textResult(JSON.stringify(result))
}

export function upsertLorebook(entries: loreBook[], { name, content, keys, newName, alwaysActive }: RisuAccessArgs) {
  const entry = entries.find(item => loreName(item) === name)
  if (!entry) {
    entries.push({
      key: alwaysActive ? '' : keys?.join(',') || '',
      content: content || '',
      comment: newName || name,
      alwaysActive: alwaysActive || false,
      secondkey: '',
      selective: false,
      insertorder: 100,
      mode: 'normal',
    })
    return 'added'
  }
  if (content !== undefined) entry.content = content
  if (keys !== undefined) entry.key = alwaysActive ? '' : keys.join(',')
  if (newName !== undefined) entry.comment = newName
  if (alwaysActive !== undefined) {
    entry.alwaysActive = alwaysActive
    if (alwaysActive) entry.key = ''
  }
  return 'updated'
}

export function regexName(script: customscript) {
  return script.comment || 'Unnamed ' + pickHashRand(5515, script.in + script.out)
}

export function listRegexScripts(scripts: customscript[]) {
  const result = scripts.map(script => ({
    comment: regexName(script),
    in: script.in,
    out: script.out,
    type: script.type,
    flag: script.flag,
    ableFlag: script.ableFlag,
  }))
  return textResult(JSON.stringify(result))
}

export function upsertRegex(
  scripts: customscript[],
  { name, newName, in: regexIn, out: regexOut, type, flag, ableFlag }: RisuAccessArgs,
) {
  const script = scripts.find(item => regexName(item) === name)
  if (!script) {
    scripts.push({
      comment: newName || name,
      in: regexIn || '',
      out: regexOut || '',
      type: type || 'editdisplay',
      flag: flag || '',
      ableFlag: ableFlag !== undefined ? ableFlag : true,
    })
    return 'added'
  }
  if (newName !== undefined) script.comment = newName
  if (regexIn !== undefined) script.in = regexIn
  if (regexOut !== undefined) script.out = regexOut
  if (type !== undefined) script.type = type
  if (flag !== undefined) script.flag = flag
  if (ableFlag !== undefined) script.ableFlag = ableFlag
  return 'updated'
}
