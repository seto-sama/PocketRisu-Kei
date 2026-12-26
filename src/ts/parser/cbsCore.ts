import type { matcherArg, RegisterCallback } from '../cbs.ts'
import type { Database, character } from '../storage/database.svelte.ts'

import {
  blockEndMatcher,
  commentEnd,
  blockStartMatcher,
  expandEach,
  legacyBlockMatcher,
  parseEachSpec,
  trimWhenBranch,
  type CbsBlock,
  type EachLoop,
  type EachRows,
  type LoopToken,
} from './cbsBlocks.ts'

export { dateTimeFormat, makeArray, parseArray, parseDict, risuEscape, risuUnescape } from './cbsValues.ts'

export type CbsConditions = { firstmsg?: boolean; chatRole?: string }
export type CbsParserArg = {
  chatID?: number
  db?: Database
  chara?: string | character
  rmVar?: boolean
  var?: { [key: string]: string }
  tokenizeAccurate?: boolean
  consistantChar?: boolean
  visualize?: boolean
  role?: string
  runVar?: boolean
  functions?: Map<string, string>
  callStack?: number
  variableOverrides?: matcherArg['variableOverrides']
  cbsConditions?: CbsConditions
}
export type CbsParserEnv = {
  matchers: Map<string, RegisterCallback>
  ensureMatchers?: () => void
  calcString: (text: string) => number
  getChatVar: (key: string) => string
  getGlobalChatVar: (key: string) => string
  getDatabase: () => Database
  getSelectedCharacter: (db: Database) => character | undefined
}

function matcher(
  p1: string,
  matcherArg: matcherArg,
  vars: { [key: string]: string } | null,
  env: CbsParserEnv,
  token?: LoopToken,
): ReturnType<RegisterCallback> {
  env.ensureMatchers?.()
  try {
    if (token?.command) {
      const { name, args } = token.command
      return env.matchers.get(name)?.(p1, matcherArg, args.slice(), vars)
    }
    if (p1.startsWith('? ')) return env.calcString(p1.slice(2)).toString()
    const colonIndex = p1.indexOf(':')
    const rawName = colonIndex < 0 ? p1 : p1.slice(0, colonIndex)
    const name = /^[a-z0-9]+$/.test(rawName) ? rawName : rawName.toLocaleLowerCase().replace(/[\s_-]/g, '')
    const callback = env.matchers.get(name)
    if (callback) {
      const args = colonIndex < 0 ? [] : commandArgs(p1, colonIndex)
      if (token?.type === 'tag') token.command = { name, args: args.slice() }
      return callback(p1, matcherArg, args, vars)
    }
  } catch {}
  return null
}

function commandArgs(p1: string, colonIndex: number) {
  const separator = p1[colonIndex + 1] === ':' ? '::' : ':'
  const start = colonIndex + separator.length
  const next = p1.indexOf(separator, start)
  if (next < 0) return [p1.slice(start)]
  const last = next + separator.length
  if (p1.indexOf(separator, last) < 0) return [p1.slice(start, next), p1.slice(last)]
  return p1.slice(start).split(separator)
}

export function hasCbsSyntax(text: string) {
  return text.includes('{{') || text.includes('{#') || /<(?:user|char|bot)>/i.test(text)
}

export function parseCbs(da: string, arg: CbsParserArg, env: CbsParserEnv): string {
  if (da == null) return ''
  arg.callStack = (arg.callStack ?? 0) + 1
  if (arg.callStack > 20) return 'ERROR: Call stack limit reached'
  if (!hasCbsSyntax(da)) return da
  const db = arg.db ?? env.getDatabase()
  let chara = arg.chara || null
  if (arg.tokenizeAccurate && !chara && !env.getSelectedCharacter(db)) chara = 'bot'
  let pointer = 0
  type Frame = CbsBlock | 'tag' | 'literal'
  const stack: { type: Frame; output: string; pastElse: boolean }[] = []
  let pureMode = false
  let tempVar: { [key: string]: string } = {}
  let functions = arg.functions
  const context = {
    chatID: arg.chatID ?? -1,
    chara,
    rmVar: arg.rmVar ?? false,
    db,
    var: arg.var ?? null,
    tokenizeAccurate: arg.tokenizeAccurate ?? false,
    displaying: arg.visualize ?? false,
    role: arg.role,
    runVar: arg.runVar ?? false,
    consistantChar: arg.consistantChar ?? false,
    cbsConditions: arg.cbsConditions ?? {},
    variableOverrides: arg.variableOverrides,
    callStack: arg.callStack,
    output: '',
  }
  function enter(type: Frame, pastElse = false) {
    stack.push({ type, output: context.output, pastElse })
    context.output = ''
  }
  function leave() {
    const text = context.output
    context.output = stack.pop()!.output
    return text
  }
  da = da.replace(/<(user|char|bot)>/gi, '{{$1}}')
  const opener = /\{[{#]/g
  const delimiter = /\{[{#]|[}#]\}/g
  const pending: EachRows[] = []
  let loop: EachLoop | undefined
  let lastEach: ReturnType<typeof parseEachSpec>
  const unclosed = new Set<number>()
  while (pointer < da.length || pending.length) {
    const token = loop?.tokens[loop.index++]
    let dat: string
    if (token) {
      context.output += token.text
      switch (token.type) {
        case 'open':
          enter('tag')
          continue
        case 'slot':
          context.output += loop.items[loop.row]
          continue
        case 'end':
          loop.index = 0
          if (++loop.row === loop.items.length) loop = undefined
          continue
        case 'close':
          if (stack.at(-1)?.type !== 'tag') {
            context.output += '}}'
            continue
          }
      }
      dat = token.tag ?? leave()
    } else {
      const scan = stack.length && stack[stack.length - 1].type === 'tag' ? delimiter : opener
      scan.lastIndex = pointer
      if (!scan.test(da)) {
        let next: string | EachLoop = ''
        while (!next && pending.length) {
          const { value, done } = pending.at(-1)!.next()
          if (done) pending.pop()
          next = value
        }
        if (typeof next !== 'string') {
          loop = next
          continue
        }
        const tail = da.slice(pointer)
        // An expansion can end halfway through a two-character delimiter.
        if (next && tail && scan.test(tail.at(-1) + next[0])) {
          context.output += tail.slice(0, -1)
          da = tail.at(-1) + next
        } else {
          context.output += tail
          if (!next) break
          da = next
        }
        pointer = 0
        unclosed.clear()
        continue
      }
      const start = scan.lastIndex - 2
      if (start > pointer) context.output += da.slice(pointer, start)
      pointer = scan.lastIndex
      if (da[start] === '{') {
        // Skip the whole comment so tags inside it never run or open blocks.
        const end = da.startsWith('//', pointer) ? commentEnd(da, start, unclosed) : -1
        if (end >= 0) {
          if (pureMode) context.output += da.slice(start, end)
          pointer = end
          continue
        }
        enter('tag')
        continue
      }
      dat = leave()
      if (da[start] === '#') {
        context.output += legacyBlockMatcher(dat) ?? `{#${dat}#}`
        continue
      }
    }
    if (dat === ':else') {
      const frame = stack.at(-1)
      const block = frame?.type
      if (typeof block === 'object' && block.type === 'when' && !frame.pastElse) {
        const text = leave()
        if (block.truthy) context.output += trimWhenBranch(text, block.keep, 'before-else')
        enter(block, true)
        pureMode = block.truthy
        continue
      }
    }
    if (dat.startsWith('#') || dat.startsWith(':')) {
      const block = pureMode ? null : blockStartMatcher(dat, context, env)
      if (!block) {
        context.output += `{{${dat}}}`
        if (pureMode && dat !== ':else') enter('literal')
        continue
      }
      if (block.type === 'ignore' && token?.skip) {
        loop.index = token.skip
        continue
      }
      enter(block)
      pureMode =
        block.type === 'when'
          ? !block.truthy
          : ['ignore', 'pure', 'each', 'function', 'pure-display', 'escape'].includes(block.type)
      continue
    }
    if (dat.startsWith('/') && !dat.startsWith('//')) {
      const frame = stack.at(-1)
      const block = frame?.type
      if (typeof block === 'object') {
        pureMode = false
        const body = leave()
        if (block.type === 'each') {
          if (lastEach?.spec !== block.spec) lastEach = parseEachSpec(block.spec)
          const expansion = expandEach(lastEach, body, da.slice(pointer))
          if (typeof expansion === 'string') context.output += expansion
          else {
            loop = undefined
            pending.push(expansion)
            pointer = da.length
          }
        } else if (block.type === 'function') {
          functions ??= new Map()
          functions.set(block.name, body.trim())
        } else if (block.type === 'when') {
          // Only the branch that ran has output here.
          if (block.truthy !== frame.pastElse) {
            context.output += trimWhenBranch(body, block.keep, frame.pastElse ? 'after-else' : undefined)
          }
        } else {
          context.output += blockEndMatcher(body, block)
        }
        continue
      }
      if (block === 'literal') {
        const body = leave()
        context.output += body + `{{${dat}}}`
        continue
      }
    }
    if (!pureMode && dat.startsWith('//')) continue
    if (!pureMode && dat.startsWith('call::')) {
      if (arg.callStack > 20) {
        context.output += `ERROR: Call stack limit reached`
        continue
      }
      const args = dat.slice(6).split('::')
      let data = functions?.get(args[0])
      if (data !== undefined) {
        for (let i = 0; i < args.length; i++) data = data.replaceAll(`{{arg::${i}}}`, args[i])
        arg.functions = functions
        context.output += parseCbs(data, arg, env)
        continue
      }
    }
    const result = pureMode ? null : matcher(dat, context, tempVar, env, token)
    if (result != null && typeof result !== 'string') {
      context.output += result.text
      tempVar = result.var
      if (tempVar.__force_return__) return tempVar.__return__ ?? 'null'
    } else context.output += result ?? `{{${dat}}}`
  }
  let result = ''
  while (stack.length) {
    const prefix = stack.at(-1).type === 'tag' ? '{{' : '<'
    result = prefix + leave() + result
  }
  return context.output + result
}
