import { bindCharacter, bindImport, bindModule, bindRoom } from './creation'
import { bindField, bindMessage } from './fieldProposals'
import { bindAdd, bindMessageRemoval, bindRemove, bindVariable } from './itemProposals'
import { bindBookmark, type Binding, type ChangeEnv } from './proposals'
import type { Proposal } from './types'

const binders = {
  field: bindField,
  message: bindMessage,
  add: bindAdd,
  remove: bindRemove,
  removeMessage: bindMessageRemoval,
  variable: bindVariable,
  bookmark: bindBookmark,
  module: bindModule,
  character: bindCharacter,
  chat: bindRoom,
  import: bindImport,
}

export type Change = Parameters<(typeof binders)[keyof typeof binders]>[1]

// What a change belongs to. Personas, settings, presets and modules are shared by all cards.
export function scopeOf(change: Change): 'card' | 'room' | undefined {
  switch (change.type) {
    case 'field':
      // Live toggles follow the room on screen.
      if (change.local || change.key.startsWith('toggles.')) return 'room'
      return /^(?:profile|assets)\.|\.card\./.test(change.key) ? 'card' : undefined
    case 'add':
    case 'remove':
      if (change.kind === 'local_lorebook') return 'room'
      return change.kind === 'persona' ? undefined : 'card'
    case 'module':
      return change.enable ? 'room' : undefined
    case 'character':
      return undefined
    default:
      return 'room'
  }
}

export function reviveProposal(env: ChangeEnv, proposal: Proposal) {
  const { change, status } = proposal
  const bindChange = binders[change.type] as (env: ChangeEnv, change: Change) => Binding<Change>
  const { revert, ...binding } = bindChange(env, change)
  Object.assign(proposal, binding)
  if (status === 'applied' && !('undoLost' in change && change.undoLost)) proposal.revert = revert
}

// Best effort: what cannot be found yet, such as an item of a room that is not open, is looked up again later.
export function locateProposals(proposals: Proposal[]) {
  for (const proposal of proposals) {
    try {
      proposal.locate?.()
    } catch {
      continue
    }
  }
}
