import { addLog } from './log'
import { triggerCodeLogEntries } from '../../shared/triggerCode.mjs'

export function logRemovedTriggerCode(removed: { owner: string; code: string }[]) {
    for (const item of removed) {
        for (const entry of triggerCodeLogEntries(item)) addLog({ level: 'warning', ...entry, source: 'triggers' })
    }
}
