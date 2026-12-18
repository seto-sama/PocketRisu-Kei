import { describe, it, expect, vi } from 'vitest'
import { runHookPipeline, type BeforeTTSContext, type BeforeTTSResult, type TTSHookFn } from './ttsHooks'

const makeCtx = (overrides: Partial<BeforeTTSContext> = {}): BeforeTTSContext => ({
  text: 'hello',
  ttsMode: 'elevenlab',
  characterId: 'char-1',
  ...overrides,
})

describe('runHookPipeline', () => {
  it("chains two hooks — second sees the first's output", async () => {
    const a: TTSHookFn<BeforeTTSContext, BeforeTTSResult> = async c => ({ text: c.text + ' A' })
    const b: TTSHookFn<BeforeTTSContext, BeforeTTSResult> = async c => ({ text: c.text + ' B' })
    const result = await runHookPipeline([a, b], makeCtx(), 1000)
    expect(result.ctx.text).toBe('hello A B')
  })

  it('short-circuits on skip=true and does not call later hooks', async () => {
    const a: TTSHookFn<BeforeTTSContext, BeforeTTSResult> = async () => ({ skip: true })
    const b = vi.fn<TTSHookFn<BeforeTTSContext, BeforeTTSResult>>(async c => ({ text: c.text + ' B' }))
    const result = await runHookPipeline([a, b], makeCtx(), 1000)
    expect(result.skip).toBe(true)
    expect(b).not.toHaveBeenCalled()
  })

  it('isolates a hook that throws — continues with next hook, keeps original ctx for the throwing one', async () => {
    const a: TTSHookFn<BeforeTTSContext, BeforeTTSResult> = async () => {
      throw new Error('boom')
    }
    const b: TTSHookFn<BeforeTTSContext, BeforeTTSResult> = async c => ({ text: c.text + ' B' })
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const result = await runHookPipeline([a, b], makeCtx(), 1000)
      expect(result.skip).toBe(false)
      expect(result.ctx.text).toBe('hello B')
    } finally {
      errSpy.mockRestore()
    }
  })

  it('isolates a hook that exceeds the timeout', async () => {
    vi.useFakeTimers()
    const slow: TTSHookFn<BeforeTTSContext, BeforeTTSResult> = () =>
      new Promise(() => {
        /* never resolves */
      })
    const fast: TTSHookFn<BeforeTTSContext, BeforeTTSResult> = async c => ({ text: c.text + ' F' })
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const resultPromise = runHookPipeline([slow, fast], makeCtx(), 50)
      await vi.advanceTimersByTimeAsync(50)
      const result = await resultPromise
      expect(result.skip).toBe(false)
      expect(result.ctx.text).toBe('hello F')
    } finally {
      errSpy.mockRestore()
      vi.useRealTimers()
    }
  })
})
