import { describe, expect, it } from 'vitest'
import {
    getChatBodyRenderCache,
    setChatBodyRenderCache,
} from './chatBodyRenderCache'

describe('chatBodyRenderCache', () => {
    it('validates render identity and replaces older entries for the same message', () => {
        const entry = {
            sourceData: 'source',
            html: '<p>translated</p>',
            translated: true,
            translationCacheKey: 'translation-key',
            translationCacheRevision: 3,
        }
        setChatBodyRenderCache('room:message', entry)

        expect(getChatBodyRenderCache('room:message', 'source', 3)?.html)
            .toBe('<p>translated</p>')
        expect(getChatBodyRenderCache('room:message', 'edited', 3)).toBeNull()
        expect(getChatBodyRenderCache('room:message', 'source', 4)).toBeNull()
        expect(getChatBodyRenderCache('room:message', 'source', 3, true)?.html)
            .toBe('<p>translated</p>')
        expect(getChatBodyRenderCache('room:message', 'source', 3, false)).toBeNull()

        setChatBodyRenderCache('room:message', { ...entry, html: 'new', translationCacheRevision: 4 })
        expect(getChatBodyRenderCache('room:message', 'source', 3)).toBeNull()
        expect(getChatBodyRenderCache('room:message', 'source', 4)?.html).toBe('new')
    })
})
