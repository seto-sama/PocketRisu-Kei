// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanupMounted, createTarget, mountTest } from 'src/lib/__testMount'
import { language } from 'src/lang'
import InlayImageGallery from './InlayImageGallery.svelte'
import { listInlayExplorerItems } from 'src/ts/process/files/inlays'

vi.mock(import('src/ts/process/files/inlays'), async importOriginal => ({
  ...(await importOriginal()),
  getCharacterChatIndex: () => [],
  listInlayExplorerItems: vi.fn(),
}))

afterEach(cleanupMounted)

it('shows why the gallery failed to load and loads it on retry', async () => {
  vi.mocked(listInlayExplorerItems).mockRejectedValueOnce(new Error('server unavailable')).mockResolvedValueOnce([])
  const target = createTarget()
  mountTest(InlayImageGallery, { target })
  await vi.waitFor(() => expect(target.textContent).toContain('server unavailable'))
  expect(target.textContent).not.toContain(language.inlayGallery.inlayEmpty)
  const buttons = Array.from(target.querySelectorAll('button'))
  buttons.find(button => button.textContent?.trim() === language.requestDiagnostics.retry)!.click()
  await vi.waitFor(() => expect(target.textContent).toContain(language.inlayGallery.inlayEmpty))
  expect(target.textContent).not.toContain('server unavailable')
})
