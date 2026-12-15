export const CHARACTER_POSITION_COLUMNS = 'ABCDEFGHI'
export const CHARACTER_POSITION_ROWS = 9
export const MAX_NAI_CHARACTERS = 6

interface CharacterPrompt {
    prompt: string
    position?: string
}

// A `<<` followed by another `<` belongs to tags such as `deluxe<<<`.
const characterSection = />>(?:([A-Ia-i][1-9])\|)?([\s\S]*?)<<(?!<)/g

function tidyTags(text: string): string {
    return text.replace(/,(?:\s*,)+/g, ',').replace(/^[\s,]+|[\s,]+$/g, '')
}

export function parseCharacterPrompts(text: string): { base: string; characters: CharacterPrompt[] } {
    const characters: CharacterPrompt[] = []
    const base = text.replace(characterSection, (_section, position: string | undefined, prompt: string) => {
        characters.push({ prompt: tidyTags(prompt), position: position?.toUpperCase() })
        return ','
    })
    return characters.length ? { base: tidyTags(base), characters } : { base: text, characters }
}

export function flattenCharacterPrompts(text: string): string {
    const { base, characters } = parseCharacterPrompts(text)
    if (!characters.length) return text
    return [base, ...characters.map(character => character.prompt)].filter(Boolean).join(', ')
}

// Models before V5 only accept NovelAI's 5x5 grid.
const COARSE_GRID_INDEX = [0, 0, 1, 1, 2, 3, 3, 4, 4]

export function characterPositionCenter(
    position: string | undefined,
    grid: 'fine' | 'coarse' = 'fine',
): { x: number; y: number } {
    if (!position) return { x: 0.5, y: 0.5 }
    const center = (index: number) =>
        grid === 'coarse'
            ? (COARSE_GRID_INDEX[index] + 0.5) / 5
            : Math.round(((index + 0.5) / CHARACTER_POSITION_ROWS) * 1000) / 1000
    return {
        x: center(CHARACTER_POSITION_COLUMNS.indexOf(position[0])),
        y: center(Number(position[1]) - 1),
    }
}

export function setCharacterPosition(text: string, index: number, position: string | undefined): string {
    let current = 0
    return text.replace(characterSection, (section, _position, prompt: string) =>
        current++ === index ? `>>${position ? `${position}|` : ''}${prompt}<<` : section,
    )
}
