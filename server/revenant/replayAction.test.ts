// @vitest-environment node
import { describe, expect, it } from 'vitest'
import * as replayPkg from './replayAction.js'

const {
    normalizeReplayActionId,
    resolveReplayAction,
} = replayPkg as any

describe('Revenant replay actions', () => {
    it('normalizes long ids and reuses the same key for replay lookup', () => {
        const raw = `trigger.${'nested.'.repeat(30)}provider.llm`
        const actionId = normalizeReplayActionId(raw)
        expect(actionId.length).toBeLessThanOrEqual(128)
        expect(resolveReplayAction({}, raw, 'provider.llm', { prompt: 'hello' }).action.actionId).toBe(actionId)
        expect(resolveReplayAction({ [actionId]: 'done' }, raw, 'provider.llm', {}).value).toBe('done')
    })
})
