// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { cleanupMounted, mountTest, createTarget } from 'src/lib/__testMount'
import UsagePanel from './UsagePanel.svelte'
import { language } from 'src/lang'

vi.mock('src/ts/globalApi.svelte', () => ({ forageStorage: { createAuth: async () => 'auth' } }))
vi.mock('src/ts/stores.svelte', () => ({ DBState: { db: { statics: {} } } }))
vi.mock('src/ts/preset/registry/remote', () => ({ getModelsDevCatalog: async () => undefined }))
vi.mock('src/ts/alert.svelte', () => ({
  alertConfirm: vi.fn(async () => true),
  alertMd: vi.fn(),
  notifyError: vi.fn(),
}))

const fetchMock = vi.fn()

function serveUsage(entries: object[]) {
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
    Response.json(init?.method === 'DELETE' ? {} : { content: entries, total: entries.length }),
  )
}

async function renderPanel(model: string) {
  const target = createTarget()
  mountTest(UsagePanel, { target })
  await vi.waitFor(() => expect(target.textContent).toContain(model))
  return target
}

const text = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const card = (target: HTMLElement, label: string) =>
  text(Array.from(target.querySelectorAll('div')).find(div => text(div) === label)?.nextElementSibling)
const findButton = (target: HTMLElement, label: string) =>
  Array.from(target.querySelectorAll('button')).find(button => text(button).includes(label))!

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(async () => {
  await cleanupMounted()
  vi.unstubAllGlobals()
})

test('weights the cache hit card by input tokens and shows a dash without any input', async () => {
  const timestamp = Date.now()
  serveUsage([
    { jobId: 'a', timestamp, model: 'cached', promptTokens: 900, cachedTokens: 720 },
    { jobId: 'b', timestamp, model: 'uncached', promptTokens: 100 },
  ])
  expect(card(await renderPanel('uncached'), language.usageCacheHit)).toBe('72%')

  serveUsage([{ jobId: 'c', timestamp, model: 'no-input' }])
  expect(card(await renderPanel('no-input'), language.usageCacheHit)).toBe('—')
})

test('summarizes a request in its row and offers exact counts and delete in its menu', async () => {
  serveUsage([
    {
      jobId: 'job-1',
      timestamp: Date.now(),
      model: 'test-model',
      provider: 'test-provider',
      // Anthropic reports input without its cache reads and writes.
      promptTokens: 23_659,
      completionTokens: 1_234,
      cacheReadTokens: 96_340,
      cacheCreationTokens: 8_451,
      reasoningTokens: 567,
      gatewayCost: 0.05,
    },
  ])
  const target = await renderPanel('test-model')
  const row = findButton(target, 'test-model')
  for (const part of ['128K', '75%', '1.2K', '$0.050']) expect(text(row)).toContain(part)

  row.focus()
  row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await vi.waitFor(() =>
    expect(Array.from(document.querySelectorAll('dd'), text)).toEqual(['128,450', '96,340', '8,451', '1,234', '567']),
  )

  document.querySelector<HTMLElement>('[role="menuitem"]')!.click()
  await vi.waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith('/api/logs/usage/job-1', expect.objectContaining({ method: 'DELETE' })),
  )
})

test('colors each cache hit rate by how much of the input was cached', async () => {
  const timestamp = Date.now()
  serveUsage(
    [70, 69, 30, 29].map(cachedTokens => ({
      jobId: `job-${cachedTokens}`,
      timestamp,
      model: `model-${cachedTokens}`,
      promptTokens: 100,
      cachedTokens,
    })),
  )
  const target = await renderPanel('model-29')
  const colorOf = (rate: number) =>
    Array.from(findButton(target, `model-${rate}`).querySelectorAll('span'))
      .find(span => text(span) === `${rate}%`)!
      .className.match(/text-(success|warning|danger)/)?.[1]
  expect([70, 69, 30, 29].map(colorOf)).toEqual(['success', 'warning', 'warning', 'danger'])
})
