import { activeRegexScriptTypes } from './regexScriptCore'
import type { customscript } from '../storage/database.svelte'

export type ActiveRegexScriptType = (typeof activeRegexScriptTypes)[number]
export interface RegexScriptGroup {
  scripts: customscript[]
  indexes: number[]
}

const activeTypeSet = new Set<string>(activeRegexScriptTypes)

function isActiveRegexScriptType(type: string): type is ActiveRegexScriptType {
  return activeTypeSet.has(type)
}

function scriptContentKey(script: customscript): string {
  const content = Object.entries(script)
    .filter(([key, value]) => key !== 'type' && key !== 'ableFlag' && key !== 'flag' && value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
  content.push(['ableFlag', !!script.ableFlag])
  if (script.ableFlag) content.push(['flag', script.flag || 'g'])
  return JSON.stringify(content)
}

// Keep single-type records compatible; same-type duplicates may be intentional.
export function groupRegexScripts(scripts: customscript[]): RegexScriptGroup[] {
  const groups: RegexScriptGroup[] = []
  const compatibleGroups = new Map<string, RegexScriptGroup[]>()
  scripts.forEach((script, index) => {
    if (!isActiveRegexScriptType(script.type)) {
      groups.push({ scripts: [script], indexes: [index] })
      return
    }
    const key = scriptContentKey(script)
    const candidates = compatibleGroups.get(key) ?? []
    const group = candidates.find(candidate => candidate.scripts.every(member => member.type !== script.type))
    if (group) {
      group.scripts.push(script)
      group.indexes.push(index)
      return
    }
    const newGroup = { scripts: [script], indexes: [index] }
    groups.push(newGroup)
    candidates.push(newGroup)
    compatibleGroups.set(key, candidates)
  })
  return groups
}

export function syncRegexScriptGroup({ scripts: [primary, ...rest] }: RegexScriptGroup): void {
  for (const member of rest) {
    // A flag kept only here would split the group once flags are enabled.
    if (!('flag' in primary)) delete member.flag
    Object.assign(member, { ...primary, type: member.type })
  }
}

function removeScripts(scripts: customscript[], removed: Set<customscript>): customscript[] {
  return scripts.filter(script => !removed.has(script))
}

// Preserve the primary object so open/edit UI state survives type changes.
export function setRegexScriptTypes(
  scripts: customscript[],
  { scripts: members }: RegexScriptGroup,
  types: string[],
): customscript[] {
  const [primary, ...others] = members
  const kept = others.filter(script => types.includes(script.type))
  const missing = types.filter(type => members.every(script => script.type !== type))
  if (!types.includes(primary.type)) primary.type = missing.shift() ?? kept.shift()!.type
  const next = removeScripts(scripts, new Set(others.filter(script => !kept.includes(script))))
  const last = next.findLastIndex(script => script === primary || kept.includes(script))
  next.splice(last + 1, 0, ...missing.map(type => ({ ...primary, type })))
  return next
}

export function toggleRegexScriptType(
  scripts: customscript[],
  group: RegexScriptGroup,
  type: ActiveRegexScriptType | 'disabled',
): customscript[] {
  const active = group.scripts.map(script => script.type).filter(isActiveRegexScriptType)
  const types = active.includes(type as ActiveRegexScriptType)
    ? active.filter(item => item !== type)
    : [...active, type]
  return setRegexScriptTypes(scripts, group, type === 'disabled' || !types.length ? ['disabled'] : types)
}

// The types of a group as one comma-separated value, always in the same order.
export const regexScriptGroupType = ({ scripts }: RegexScriptGroup) =>
  scripts.length === 1
    ? scripts[0].type
    : activeRegexScriptTypes.filter(type => scripts.some(script => script.type === type)).join(',')

export const splitRegexScriptTypes = (script: customscript): customscript[] =>
  script.type.split(',').map(type => ({ ...script, type }))

export function removeRegexScriptGroup(scripts: customscript[], group: RegexScriptGroup): customscript[] {
  return removeScripts(scripts, new Set(group.scripts))
}

export function reorderRegexScriptGroups(groups: RegexScriptGroup[], firstIndexes: number[]): customscript[] {
  const byFirstIndex = new Map(groups.map(group => [group.indexes[0], group]))
  return firstIndexes.flatMap(index => byFirstIndex.get(index)?.scripts ?? [])
}
