import { language } from 'src/lang'
import type { character } from '../storage/database.svelte'
import { aiWatermarkingLawApplies } from '../globalApi.svelte'
import { processScriptFull } from '../process/scripts'
import { findCharacterbyId } from '../util'
import type { CbsConditions } from './cbsCore'
import { risuChatParser } from './cbsParser'
import { parseAdditionalAssets, resolveAssetPromptTags } from './chatAssets.svelte'
import { encodeStyle, sanitizeOnboardingHtml, trimMarkdown } from './htmlSanitize'
import { parseInlayAssets, resolveInlaySizes } from './inlayRender'
import { renderHighlightableMarkdown } from './markdownRender'
import type { MarkdownRenderMode, simpleCharacterArgument } from './types'

function parseThoughtsAndTools(data: string, inlineThoughts = false) {
    if (!data.includes('<Thoughts>') && !data.includes('<tool_call>')) return data
    let result = '',
        i = 0
    const renderInlineThoughts = (thoughts: string) =>
        `<div class="x-risu-streaming-thoughts"><div><strong>${language.cot}</strong></div>${thoughts}</div>`
    while (i < data.length) {
        if (data.slice(i, i + 10) === '<Thoughts>') {
            let j = i + 10,
                depth = 1
            while (j < data.length && depth > 0) {
                if (data.slice(j, j + 10) === '<Thoughts>') depth++
                if (data.slice(j, j + 11) === '</Thoughts>') depth--
                j++
            }
            if (depth === 0) {
                const thoughts = data.substring(i + 10, j - 1)
                result += inlineThoughts
                    ? renderInlineThoughts(thoughts)
                    : `<details class="x-risu-thoughts"><summary>${language.cot}</summary>${thoughts}</details>`
                i = j + 10
                continue
            }
            if (inlineThoughts) {
                result += renderInlineThoughts(data.substring(i + 10))
                break
            }
        }
        result += data[i++]
    }
    return result.replace(/<tool_call>(.+?)<\/tool_call>/gms, (full, txt: string) => {
        return `<div class="x-risu-tool-call">🛠️ ${language.toolCalled.replace('{{tool}}', txt.split('\uf100')[1] ?? 'unknown')}</div>\n\n`
    })
}

export async function prepareMarkdownSource(
    data: string,
    charArg: character | simpleCharacterArgument | string = null,
    mode: MarkdownRenderMode = 'normal',
    chatID = -1,
    cbsConditions: CbsConditions = {},
    options: { inlineThoughts?: boolean } = {},
) {
    const additionalAssetMode = mode === 'back' ? 'back' : 'normal'
    const char = typeof charArg === 'string' ? findCharacterbyId(charArg) : charArg

    if (char) {
        data = await parseAdditionalAssets(data, char, additionalAssetMode, {
            ch: chatID,
        })
        const firstParsed = data
        data = (await processScriptFull(char, data, 'editdisplay', chatID, cbsConditions)).data
        // After display regex, so a bot's own regex can still rewrite asset tags first.
        data = resolveAssetPromptTags(data, char)
        if (firstParsed !== data) {
            data = await parseAdditionalAssets(data, char, additionalAssetMode, {
                ch: chatID,
            })
        }
    }

    data ??= ''
    // After display scripts, which may add inlays, so none grows from a placeholder.
    await resolveInlaySizes(data).catch(() => {})
    data = parseInlayAssets(data)
    data = parseThoughtsAndTools(data, options.inlineThoughts === true)
    return encodeStyle(data)
}

export async function renderPreparedMarkdown(data: string, mode: MarkdownRenderMode = 'normal') {
    if (mode === 'normal' || mode === 'notrim') {
        data = await renderHighlightableMarkdown(data)

        if (mode === 'notrim') {
            return data
        }
    }
    return trimMarkdown(data)
}

export async function ParseMarkdown(
    data: string,
    charArg: character | simpleCharacterArgument | string = null,
    mode: MarkdownRenderMode = 'normal',
    chatID = -1,
    cbsConditions: CbsConditions = {},
    options: { inlineThoughts?: boolean } = {},
) {
    return renderPreparedMarkdown(
        await prepareMarkdownSource(data, charArg, mode, chatID, cbsConditions, options),
        mode,
    )
}

// Scoped styles are prefixed with `.chattext`, so callers must render inside one.
export async function parseOnboardingHTML(data: string, char: character) {
    data = await parseAdditionalAssets(data ?? '', char, 'normal', { ch: -1, showImages: true })
    data = parseInlayAssets(risuChatParser(data, { chara: char }), false)
    return data ? sanitizeOnboardingHtml(data) : ''
}

const metaCodes = ['\u200B', '\u200C', '\u200D', '\uFEFF', '\u2060', '\u180E']

const encodedMetadataCache = new Map<string, string>()

function encodeMetadata(modelShortName: string) {
    const metadata = '{' + ['risuai', modelShortName.toLocaleLowerCase().replace(/[^a-z]/g, '')].join('|') + '}'

    const cached = encodedMetadataCache.get(metadata)
    if (cached !== undefined) {
        return cached
    }

    let encodedMetaCode = ''
    for (let i = 0; i < metadata.length; i++) {
        for (const digit of (metadata.charCodeAt(i) - 97).toString(6).padStart(2, '0')) {
            encodedMetaCode += metaCodes[Number(digit)]
        }
    }

    encodedMetadataCache.set(metadata, encodedMetaCode)
    return encodedMetaCode
}

export function addMetadataToElement(data: string, modelShortName: string, appendTerminalMetadata = true) {
    if (!aiWatermarkingLawApplies()) {
        return data
    }

    const encodedMetaCode = encodeMetadata(modelShortName)
    return data.replaceAll('<p>', '<p>' + encodedMetaCode) + (appendTerminalMetadata ? encodedMetaCode : '')
}

export function postTranslationParse(data: string) {
    const lines = data.split('\n').map(line => (line.trim().startsWith('<') ? line.trim() : line))
    return renderHighlightableMarkdown(lines.join('\n'))
}
