import { expect, it, vi } from 'vitest'
import { cacheReport } from './cache'
import type { Context } from './types'

vi.mock('../globalApi.svelte', () => ({
  getServerFetchLogs: async ({ chatId }) => ({
    content: [
      {
        id: chatId,
        model: 'private',
        promptTokens: 100,
        ...(chatId === 'latest' ? { cacheReadTokens: 250, cacheCreationTokens: 150 } : { cachedTokens: 30 }),
      },
    ],
  }),
  getServerFetchLogById: async id => ({
    body: JSON.stringify({ system: 'private', messages: ['shared payload', id], api_key: 'excluded' }),
    response: 'private',
    header: 'excluded',
  }),
}))

it('compares active swipes locally and reports only metrics, distinguishing inclusive and exclusive cache counts', async () => {
  const ctx = {
    db: { modelPresets: [] },
    chat: {
      message: [
        { role: 'char', chatId: 'first' },
        { role: 'user', data: 'private' },
        { role: 'char', swipes: ['a', 'b'], swipeId: 0, swipeMetadata: [{ chatId: 'latest' }, { chatId: 'unused' }] },
      ],
    },
  } as unknown as Context
  const report = await cacheReport(ctx, 0)
  expect(report.data).not.toMatch(/private|shared payload|latest|first"|excluded/)
  expect(JSON.parse(report.data).info).toMatchObject([
    { index: 2, input: 500, read: 250, written: 150, hitPercent: 50, prefix: { firstDifference: 1 } },
    { index: 0, input: 100, read: 30, hitPercent: 30 },
  ])
})
