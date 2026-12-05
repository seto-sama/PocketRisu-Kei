import { describe, expect, it } from 'vitest'
import {
    characterToPersistentShape,
    isClientWritableCharacterField,
    visitClientWritableRootValues,
} from './persistenceShape'

describe('character persistence shape', () => {
    it('removes legacy fields without changing the source character', () => {
        const character = {
            chaId: 'character',
            name: 'Name',
            chatPage: 3,
            lastInteraction: 123,
        }

        expect(characterToPersistentShape(character)).toEqual({
            chaId: 'character',
            name: 'Name',
            lastInteraction: 123,
        })
        expect(character.chatPage).toBe(3)
    })

    it('treats server-owned and legacy character fields as not client-writable', () => {
        expect(isClientWritableCharacterField('name')).toBe(true)
        expect(isClientWritableCharacterField('chatPage')).toBe(false)
        expect(isClientWritableCharacterField('lastInteraction')).toBe(false)
    })

    it('does not read server-owned root values during reactive tracking', () => {
        let messagesRead = false
        const statics = {
            imports: 2,
            get messages() {
                messagesRead = true
                return 7
            },
        }
        const visited: unknown[] = []

        visitClientWritableRootValues('statics', statics, value => visited.push(value))

        expect(visited).toEqual([2])
        expect(messagesRead).toBe(false)
    })
})
