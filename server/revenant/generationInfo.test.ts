// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { finalizeGenerationInfo } from './generationInfo.js'

function step(key: string, startedAt?: number, completedAt?: number) {
  return { key, startedAt, completedAt }
}

function workflow() {
  return {
    steps: [
      step('memory.hypav3'),
      step('model.main', 2_000, 8_500),
      step('output.transform', 8_100, 8_120),
      step('trigger.output', 8_150, 8_180),
      step('postprocess', 8_200, 8_240),
    ],
  }
}

describe('Revenant generation info', () => {
  it('finalizes message and selected swipe metadata together', () => {
    const message = {
      swipeId: 1,
      generationInfo: {
        generationId: 'generation-2',
        inputTokens: 5_539,
        outputTokens: 8_000,
        maxContext: 88_000,
        stageTiming: { stage1: 120, stage2: 0, stage3: 0, stage4: 0 },
      },
      swipeMetadata: [
        { generationInfo: { generationId: 'generation-1' } },
        { generationInfo: { generationId: 'generation-2' } },
      ],
    }
    finalizeGenerationInfo(message, workflow(), 8_000)
    expect(message.generationInfo.stageTiming).toEqual({
      stage1: 120,
      stage2: 0,
      stage3: 6_000,
      stage4: 90,
    })
    expect(message.swipeMetadata[1].generationInfo).toEqual(message.generationInfo)
    expect(message.swipeMetadata[1].generationInfo).not.toBe(message.generationInfo)
    expect(message.swipeMetadata[0].generationInfo).toEqual({ generationId: 'generation-1' })
  })

  it('adds memory tokens selected on the server only to a recorded breakdown', () => {
    const selected = {
      steps: [{ ...step('memory.hypav3', 1_000, 1_500), metadata: { promptTokens: 900 } }],
    }
    const recorded = { generationInfo: { inputTokens: 110, tokenBreakdown: { chat: 100, memory: 10 } } }
    finalizeGenerationInfo(recorded, selected, 2_000)
    expect(recorded.generationInfo).toMatchObject({ inputTokens: 1_010, tokenBreakdown: { chat: 100, memory: 910 } })

    const unrecorded = { generationInfo: { inputTokens: 110 } }
    finalizeGenerationInfo(unrecorded, selected, 2_000)
    expect(unrecorded.generationInfo).toMatchObject({ inputTokens: 110 })
    expect(unrecorded.generationInfo).not.toHaveProperty('tokenBreakdown')
  })
})
