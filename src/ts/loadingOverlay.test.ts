// @vitest-environment happy-dom
import { describe, test, expect } from 'vitest'

import { claimLoadingOverlay, dismissClaimedLoadingOverlay, overlayState } from './stores.svelte'

describe('claimLoadingOverlay', () => {
    test('a release from a superseded load leaves the newer overlay up', () => {
        const releaseFirst = claimLoadingOverlay('first')
        const releaseSecond = claimLoadingOverlay('second')
        releaseFirst()
        expect(overlayState.loadingOverlay).toMatchObject({ active: true, text: 'second' })
        releaseSecond()
        expect(overlayState.loadingOverlay.active).toBe(false)
    })

    test('switching to a hydrated chat dismisses the old load overlay', () => {
        const releaseChatA = claimLoadingOverlay('chat A')
        dismissClaimedLoadingOverlay()
        expect(overlayState.loadingOverlay.active).toBe(false)

        releaseChatA()
        expect(overlayState.loadingOverlay.active).toBe(false)
    })

    test('an overlay set by other code is not hidden by a chat load release', () => {
        const release = claimLoadingOverlay('chat')
        overlayState.loadingOverlay = { active: true, text: 'backup', onCancel: null }
        release()
        expect(overlayState.loadingOverlay).toMatchObject({ active: true, text: 'backup' })
        overlayState.loadingOverlay = { active: false, text: '', onCancel: null }
    })
})
