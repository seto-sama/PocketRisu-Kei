import type { matcherArg } from '../cbs.ts'
import type { CbsParserEnv } from './cbsCore.ts'
import { risuEscape } from './cbsValues.ts'

export const legacyBlockMatcher = (p1: string) => {
    const bn = p1.indexOf('\n')

    if (bn === -1) {
        return null
    }

    const logic = p1.substring(0, bn)
    const content = p1.substring(bn + 1)
    const statement = logic.split(' ', 2)

    switch (statement[0]) {
        case 'if': {
            if (['', '0', '-1'].includes(statement[1])) {
                return ''
            }

            return content.trim()
        }
    }

    return null
}

type blockMatch =
    | 'ignore'
    | 'parse'
    | 'nothing'
    | 'ifpure'
    | 'pure'
    | 'each'
    | 'function'
    | 'pure-display'
    | 'normalize'
    | 'escape'
    | 'newif'
    | 'newif-falsy'

export function blockStartMatcher(
    p1: string,
    matcherArg: matcherArg,
    env: CbsParserEnv,
): { type: blockMatch; type2?: string; funcArg?: string[]; mode?: string } {
    const getPreviewChatVar = (key: string) => matcherArg.variableOverrides?.chat?.[key] ?? env.getChatVar(key)
    const getPreviewGlobalVar = (key: string) =>
        matcherArg.variableOverrides?.global?.[key] ?? env.getGlobalChatVar(key)

    if (p1.startsWith('#if')) {
        const statement = p1.split(' ', 2)
        const state = statement[1]
        if (state === 'true' || state === '1') {
            return {
                type: p1.startsWith('#if_pure') ? 'ifpure' : 'parse',
            }
        }
        return { type: 'ignore' }
    }

    if (p1.startsWith('#when')) {
        if (p1.startsWith('#when ')) {
            const statement = p1.split(' ', 2)
            const state = statement[1]
            return { type: state === 'true' || state === '1' ? 'newif' : 'newif-falsy' }
        } else if (p1.startsWith('#when::')) {
            const statement = p1.split('::').slice(1)
            let mode: 'normal' | 'keep' | 'legacy' = 'normal'

            const isTruthy = (s: string) => {
                return s === 'true' || s === '1'
            }
            while (statement.length > 1) {
                const condition = statement.pop()
                const operator = statement.pop()
                switch (operator) {
                    case 'not': {
                        statement.push(isTruthy(condition) ? '0' : '1')
                        break
                    }
                    case 'keep': {
                        mode = 'keep'
                        statement.push(condition)
                        break
                    }
                    case 'legacy': {
                        mode = 'legacy'
                        statement.push(condition)
                        break
                    }
                    case 'and': {
                        const condition2 = statement.pop()
                        statement.push(isTruthy(condition) && isTruthy(condition2) ? '1' : '0')
                        break
                    }
                    case 'or': {
                        const condition2 = statement.pop()
                        statement.push(isTruthy(condition) || isTruthy(condition2) ? '1' : '0')
                        break
                    }
                    case 'is': {
                        const condition2 = statement.pop()
                        statement.push(condition === condition2 ? '1' : '0')
                        break
                    }
                    case 'isnot': {
                        const condition2 = statement.pop()
                        statement.push(condition !== condition2 ? '1' : '0')
                        break
                    }
                    case 'var': {
                        const variable = getPreviewChatVar(condition)
                        statement.push(isTruthy(variable) ? '1' : '0')
                        break
                    }
                    case 'toggle': {
                        const variable = getPreviewGlobalVar('toggle_' + condition)
                        statement.push(isTruthy(variable) ? '1' : '0')
                        break
                    }
                    case 'vis': {
                        const variable = getPreviewChatVar(statement.pop())
                        statement.push(variable === condition ? '1' : '0')
                        break
                    }
                    case 'visnot': {
                        const variable = getPreviewChatVar(statement.pop())
                        statement.push(variable !== condition ? '1' : '0')
                        break
                    }
                    case 'tis': {
                        const variable = getPreviewGlobalVar('toggle_' + statement.pop())
                        statement.push(variable === condition ? '1' : '0')
                        break
                    }
                    case 'tisnot': {
                        const variable = getPreviewGlobalVar('toggle_' + statement.pop())
                        statement.push(variable !== condition ? '1' : '0')
                        break
                    }
                    case '>': {
                        const condition2 = statement.pop()
                        statement.push(parseFloat(condition2) > parseFloat(condition) ? '1' : '0')
                        break
                    }
                    case '<': {
                        const condition2 = statement.pop()
                        statement.push(parseFloat(condition2) < parseFloat(condition) ? '1' : '0')
                        break
                    }
                    case '>=': {
                        const condition2 = statement.pop()
                        statement.push(parseFloat(condition2) >= parseFloat(condition) ? '1' : '0')
                        break
                    }
                    case '<=': {
                        const condition2 = statement.pop()
                        statement.push(parseFloat(condition2) <= parseFloat(condition) ? '1' : '0')
                        break
                    }
                    default: {
                        statement.push(isTruthy(condition) ? '1' : '0')
                        break
                    }
                }
            }

            const truthy = isTruthy(statement[0])
            if (mode === 'legacy') {
                return { type: truthy ? 'parse' : 'ignore' }
            }
            const type = truthy ? 'newif' : 'newif-falsy'
            return mode === 'keep' ? { type, type2: 'keep' } : { type }
        } else {
            return { type: 'newif-falsy' }
        }
    }
    if (p1 === '#pure') {
        return { type: 'pure' }
    }
    if (p1 === '#pure_display' || p1 === '#puredisplay') {
        return { type: 'pure-display' }
    }
    if (p1 === '#code') {
        return { type: 'normalize' }
    }
    if (p1.startsWith('#escape')) {
        const t2 = p1.substring(7).trim()
        const mode = t2 === '::keep' ? 'keep' : undefined
        return { type: 'escape', mode }
    }
    if (p1.startsWith('#each')) {
        let t2 = p1.substring(5).trim()
        let mode: string | undefined
        if (t2.startsWith('::keep ')) {
            mode = 'keep'
            t2 = t2.substring(7).trim()
        }
        if (t2.startsWith('as ')) {
            t2 = t2.substring(3).trim()
        }
        return { type: 'each', type2: t2, mode }
    }
    if (p1.startsWith('#func')) {
        const statement = p1.split(' ')
        if (statement.length > 1) {
            return { type: 'function', funcArg: statement.slice(1) }
        }
    }

    return { type: 'nothing' }
}

function trimLines(p1: string) {
    if (!p1.includes('\n')) return p1.trim()
    return p1
        .split('\n')
        .map(v => {
            return v.trimStart()
        })
        .join('\n')
        .trim()
}

export function blockEndMatcher(p1: string, type: { type: blockMatch; type2?: string; mode?: string }): string {
    const p1Trimmed = p1.trim()
    switch (type.type) {
        case 'pure':
        case 'pure-display':
        case 'function': {
            return p1Trimmed
        }
        case 'parse': {
            return trimLines(p1Trimmed)
        }
        case 'each': {
            if (type.mode === 'keep') {
                return p1
            }
            return trimLines(p1Trimmed)
        }
        case 'ifpure': {
            return p1
        }
        case 'newif':
        case 'newif-falsy': {
            const lines = p1.split('\n')

            if (lines.length === 1) {
                const elseIndex = p1.indexOf('{{:else}}')
                if (type.type === 'newif') {
                    return elseIndex === -1 ? p1 : p1.substring(0, elseIndex)
                }
                return elseIndex === -1 ? '' : p1.substring(elseIndex + 9)
            }

            const elseLine = lines.findIndex(v => {
                return v.trim() === '{{:else}}'
            })

            if (elseLine !== -1 && type.type === 'newif') {
                lines.splice(elseLine)
            }
            if (elseLine !== -1 && type.type === 'newif-falsy') {
                lines.splice(0, elseLine + 1)
            }
            if (elseLine === -1 && type.type === 'newif-falsy') {
                return ''
            }

            if (type.type2 !== 'keep') {
                while (lines.length > 0 && lines[0].trim() === '') {
                    lines.shift()
                }
                while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
                    lines.pop()
                }
            }
            return lines.join('\n')
        }

        case 'normalize': {
            return p1Trimmed
                .replaceAll('\n', '')
                .replaceAll('\t', '')
                .replaceAll(/\\u([0-9A-Fa-f]{4})/g, (match, p1) => {
                    return String.fromCharCode(parseInt(p1, 16))
                })
                .replaceAll(/\\(.)/g, (match, p1) => {
                    switch (p1) {
                        case 'n':
                            return '\n'
                        case 'r':
                            return '\r'
                        case 't':
                            return '\t'
                        case 'b':
                            return '\b'
                        case 'f':
                            return '\f'
                        case 'v':
                            return '\v'
                        case 'a':
                            // Upstream CBS maps \a to a literal "a", not BEL.
                            return 'a'
                        case 'x':
                            return '\x00'
                        default:
                            return p1
                    }
                })
        }
        case 'escape': {
            return risuEscape(type.mode === 'keep' ? p1 : p1Trimmed)
        }
        default: {
            return ''
        }
    }
}
