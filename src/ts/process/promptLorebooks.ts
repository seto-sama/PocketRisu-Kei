import type { character } from '../storage/database.svelte'
import type { OpenAIChat } from './index.svelte'
import type { loadLoreBookV3Prompt } from './lorebook.svelte'
import { renderLorebookContent } from './lorebookPrompt'

export type ActiveLorebook = Awaited<ReturnType<typeof loadLoreBookV3Prompt>>['actives'][number]

const positionRegex = /{{position::(.+?)}}/g
const descriptionPositions = new Set(['before_desc', 'after_desc', 'personality', 'scenario'])

/** Places active lorebook prompts by their `@@position`, `@@depth` and injection decorators. */
export function prepareLorebookPrompts(actives: ActiveLorebook[], char: character) {
    const injections = actives.filter(lore => lore.inject && !lore.inject.lore)

    function replacePosition(text: string) {
        let replaced = false
        const result = text.replace(positionRegex, (_match, position: string) => {
            replaced = true
            return actives
                .filter(lore => lore.pos === 'pt_' + position)
                .map(lore => lore.prompt)
                .join('\n')
        })
        return { text: result, replaced }
    }

    // Positioned lorebooks may contain further position markers; unresolved ones are dropped.
    function resolvePosition(text: string) {
        for (let depth = 0; depth < 5; depth++) {
            const next = replacePosition(text)
            text = next.text
            if (!next.replaced) break
        }
        return text.replace(positionRegex, '')
    }

    function injectInto(text: string, location: string) {
        for (const lore of injections) {
            if (lore.inject.location !== location) continue
            if (lore.inject.operation === 'append') text += ' ' + lore.prompt
            else if (lore.inject.operation === 'prepend') text = lore.prompt + ' ' + text
            else if (lore.inject.operation === 'replace') text = text.replace(lore.inject.param, lore.prompt)
        }
        return resolvePosition(text)
    }

    const render = (lore: ActiveLorebook): OpenAIChat => ({
        role: lore.role,
        content: renderLorebookContent(resolvePosition(lore.prompt), char),
    })

    const normal = actives.filter(lore => lore.pos === '' && lore.inject === null)
    const normalPrompts = normal.map(render)
    const beforeDescription: OpenAIChat[] = []
    const afterDescription: OpenAIChat[] = []
    for (const lore of actives) {
        if (!descriptionPositions.has(lore.pos)) continue
        if (lore.pos === 'before_desc') beforeDescription.unshift(render(lore))
        else afterDescription.push(render(lore))
    }
    const atEnd = actives.filter(lore => lore.pos === 'depth' && lore.depth === 0)
    // Assistant lorebooks form a prefill and must remain last.
    const postEverything = [
        ...atEnd.filter(lore => lore.role !== 'assistant'),
        ...atEnd.filter(lore => lore.role === 'assistant'),
    ].map(render)
    const depthPrompts = actives.filter(
        lore => (lore.pos === 'depth' && lore.depth > 0) || lore.pos === 'reverse_depth',
    )

    return {
        replacePosition,
        resolvePosition,
        injectInto,
        normal,
        normalPrompts,
        beforeDescription,
        afterDescription,
        postEverything,
        depthPrompts,
    }
}
