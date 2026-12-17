// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  applyPluginMemoryDecision,
  buildPluginMemoryDecision,
  pluginDisabledForMemorySession,
} from './pluginMemorySafety.svelte'

describe('plugin startup storage warning', () => {
  it('turns plugin and unclassified selections into one projection decision', () => {
    const stats = {
      totalBytes: 100,
      unclassifiedBytes: 30,
      plugins: [
        { name: 'large', displayName: 'Large', bytes: 60 },
        { name: 'small', displayName: 'Small', bytes: 10 },
      ],
    }
    expect(buildPluginMemoryDecision(stats, ['small'], true)).toEqual({
      excludedPluginNames: ['large'],
      excludeUnclassified: false,
      excludeAll: false,
    })
    expect(buildPluginMemoryDecision(stats, [], false).excludeAll).toBe(true)
  })

  it('disables selected plugins only for the filtered session', () => {
    applyPluginMemoryDecision({
      excludedPluginNames: ['large'],
      excludeUnclassified: true,
      excludeAll: false,
    })
    expect(pluginDisabledForMemorySession({ name: 'large' })).toBe(true)
    expect(pluginDisabledForMemorySession({ name: 'small' })).toBe(false)
  })
})
