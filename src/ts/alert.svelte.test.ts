import { expect, it, vi } from 'vitest'
import { mount, unmount } from 'svelte'
import { toast } from 'svelte-sonner'
import { RotateCwIcon } from '@lucide/svelte'
import { alertSelect, notifySuccess, setAlert, waitAlert } from './alert.svelte'
import Toaster from '../lib/UI/components/Toaster.svelte'

vi.mock('./log', () => ({ addLog: vi.fn() }))
vi.mock('./log-capture', () => ({ nativeConsoleError: vi.fn() }))
vi.mock('./gui/colorscheme', async () => ({ ColorSchemeTypeStore: (await import('svelte/store')).writable('light') }))

it('returns the dismissing answer even when a follow-up alert replaces it in the same tick', async () => {
    const selection = alertSelect(['a', 'b'])
    setAlert({ type: 'none', msg: '1' })
    setAlert({ type: 'wait', msg: 'Working...' })

    await expect(selection).resolves.toBe('1')
    setAlert({ type: 'none', msg: '' })
    await expect(waitAlert()).resolves.toBe('')
})

it('renders a notification action as an accessible icon button and runs its callback', async () => {
    const onClick = vi.fn()
    const target = document.createElement('div')
    document.body.append(target)
    const component = mount(Toaster, { target })
    try {
        notifySuccess('Finished', { action: { label: 'Retry', icon: RotateCwIcon, onClick } })
        await vi.waitFor(() => expect(target.querySelector('button[aria-label="Retry"]')).not.toBeNull())
        const button = target.querySelector<HTMLButtonElement>('button[aria-label="Retry"]')!
        expect(button.textContent?.trim()).toBe('')
        expect(button.querySelector('svg')).not.toBeNull()
        button.click()
        expect(onClick).toHaveBeenCalledOnce()
    } finally {
        toast.dismiss()
        await unmount(component)
        target.remove()
    }
})
