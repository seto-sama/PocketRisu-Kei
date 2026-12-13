import { expect, it } from 'vitest'
import { createNoun, englishNoun } from './noun'

it('selects singular and plural forms using the noun’s locale', () => {
    const noun = englishNoun('tree')
    expect(noun.count(0)).toBe('trees')
    expect(noun.count(1)).toBe('tree')
    expect(noun.count(2)).toBe('trees')
    expect(createNoun('fr')('arbre', 'arbres').count(0)).toBe('arbre')
})

it('supports irregular plurals and unchanged forms', () => {
    expect(englishNoun('leaf', 'leaves').count(2)).toBe('leaves')
    expect(createNoun('ko')('나무').count(2)).toBe('나무')
})
