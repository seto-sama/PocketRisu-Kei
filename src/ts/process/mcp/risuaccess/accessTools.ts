import { textResult, tool } from '../internalmcp'
import { requestImmediateSave } from 'src/ts/globalApi.svelte'
import { language } from 'src/lang'
import { alertConfirm } from 'src/ts/alert.svelte'
import type { character } from 'src/ts/storage/database.svelte'
import type { RisuModule } from '../../modules'
import {
  listLorebooks,
  getLorebooks,
  loreName,
  upsertLorebook,
  regexName,
  listRegexScripts,
  upsertRegex,
  type RisuAccessArgs,
} from './utils'

export function accessTools(target: 'module' | 'character', properties: Record<string, unknown>) {
  const id = {
    description:
      target === 'module'
        ? 'The ID of the module.'
        : 'The ID or name of the character. Use an empty string for the currently selected character.',
    type: 'string',
  }
  const regexScript = target === 'module' ? 'regex-script' : 'regex-scripts'
  const info =
    target === 'module' ? 'information about a specific Risuai module.' : 'basic information about a Risuai character.'
  const fields = {
    description: 'Specific fields to include in the result.',
    items: { enum: [...Object.keys(properties), 'id'].sort(), type: 'string' },
    type: 'array',
  }
  const data = { description: 'A map of fields to their new values.', properties, type: 'object' }
  return {
    id,
    getInfo: tool(`risu-get-${target}-info`, `Get ${info}`, { fields, id }, ['id']),
    setInfo: tool(`risu-set-${target}-info`, `Set ${info}`, { data, id }, ['data', 'id']),
    listLorebooks: tool(
      `risu-list-${target}-lorebooks`,
      `List the lorebooks of a Risuai ${target}.`,
      {
        count: {
          default: 100,
          description: 'The maximum number of lorebooks to return.',
          type: 'integer',
          ...(target === 'module' && { maximum: 100 }),
        },
        id,
        offset: { description: 'The number of lorebooks to skip for pagination.', type: 'integer' },
      },
      ['id'],
    ),
    getLorebook: tool(
      `risu-get-${target}-lorebook`,
      `Get lorebooks with specific names from a Risuai ${target}.`,
      {
        id,
        names: {
          description: 'The names of the lorebooks to retrieve.',
          items: { type: 'string' },
          type: 'array',
        },
      },
      ['id', 'names'],
    ),
    setLorebook: tool(
      `risu-set-${target}-lorebook`,
      `Update an existing lorebook of a Risuai ${target}, or create a new one if it does not exist.`,
      {
        alwaysActive: {
          default: false,
          description: 'If true, the lorebook is always active regardless of keywords.',
          type: 'boolean',
        },
        content: { description: 'The text content to be inserted into the context.', type: 'string' },
        id,
        keys: {
          description: 'An array of keywords that activate this lorebook.',
          items: { type: 'string' },
          type: 'array',
        },
        name: { description: 'The name of the lorebook to update.', type: 'string' },
        newName: { description: 'Optional new name for the lorebook.', type: 'string' },
      },
      ['id', 'name'],
    ),
    deleteLorebook: tool(
      `risu-delete-${target}-lorebook`,
      `Delete a lorebook from a Risuai ${target}.`,
      { id, name: { description: 'The name of the lorebook to delete.', type: 'string' } },
      ['id', 'name'],
    ),
    getRegex: tool(`risu-get-${target}-regex-scripts`, `Get regex scripts from a Risuai ${target}.`, { id }, ['id']),
    setRegex: tool(
      `risu-set-${target}-${regexScript}`,
      `Update an existing regex script in a Risuai ${target}, or create a new one if it does not exist.`,
      {
        ableFlag: {
          default: false,
          description: 'Set to true to use the custom "flag" string.',
          type: 'boolean',
        },
        flag: {
          description: 'Regex flags (e.g., "g", "i", "m") used when "ableFlag" is true.',
          type: 'string',
        },
        id,
        in: { description: 'The regex pattern to match.', type: 'string' },
        name: { description: 'The name of the script to update.', type: 'string' },
        newName: { description: 'Optional new name for the script.', type: 'string' },
        out: { description: 'The string to replace matches with.', type: 'string' },
        type: {
          description: 'The hook where the regex is applied.',
          enum: ['editdisplay', 'editinput', 'editoutput', 'editprocess'],
          type: 'string',
        },
      },
      ['id', 'name'],
    ),
    deleteRegex: tool(
      `risu-delete-${target}-${regexScript}`,
      `Delete a regex script from a Risuai ${target}.`,
      { id, name: { description: 'The name of the regex script to delete.', type: 'string' } },
      ['id', 'name'],
    ),
    getLua: tool(`risu-get-${target}-lua-script`, `Get the Lua script from a Risuai ${target} trigger.`, { id }, [
      'id',
    ]),
    setLua: tool(
      `risu-set-${target}-lua-script`,
      `Update the Lua script of a Risuai ${target}.`,
      { code: { description: 'The new Lua code.', type: 'string' }, id },
      ['code', 'id'],
    ),
  }
}

export function promptAccess(tool: string, action: string) {
  return alertConfirm(language.mcpAccessPrompt(tool, action))
}

function removeNamed<T>(items: T[], getName: (item: T) => string, name: string) {
  const index = items.findIndex(item => getName(item) === name)
  if (index < 0) return 'missing'
  items.splice(index, 1)
  return 'deleted'
}

// Autosave only follows the open character.
export async function saveCharacterEdit(entity: character | RisuModule) {
  if ('chaId' in entity) await requestImmediateSave({ characterIds: [entity.chaId] })
}

export async function handleAccess(
  tools: ReturnType<typeof accessTools>,
  toolName: string,
  args: RisuAccessArgs,
  find: (id: string) => character | RisuModule,
  missing: (id: string) => ReturnType<typeof textResult>,
) {
  const { id, getInfo, setInfo, ...operations } = tools
  if (!Object.values(operations).some(tool => tool.name === toolName)) return null
  const entity = find(args.id)
  if (!entity) return missing(args.id)
  const isChar = 'chaId' in entity
  const target = isChar ? 'character' : 'module'
  const subject = `${target} (${entity.name})`
  const label = isChar ? `character ${entity.name || entity.chaId}` : `module ${entity.name}`
  const { name, newName, count = 100, offset = 0 } = args
  const lore = () => (isChar ? entity.globalLore : entity.lorebook)
  const lua = () => (isChar ? entity.triggerscript : entity.trigger)?.[0]?.effect?.[0]
  switch (toolName) {
    case tools.listLorebooks.name:
      return listLorebooks(lore() ?? [], count, offset)
    case tools.getLorebook.name:
      return getLorebooks(lore() ?? [], args.names)
    case tools.getRegex.name:
      return listRegexScripts((isChar ? entity.customscript : entity.regex) ?? [])
    case tools.getLua.name: {
      const effect = lua()
      if (effect?.type === 'triggerlua' && effect.code.trim()) return textResult(effect.code)
      return textResult(
        isChar
          ? 'Error: This character does not contain a Lua trigger as the first trigger.'
          : 'Error: This module does not contain a Lua trigger.',
      )
    }
    case tools.setLua.name: {
      if (!(await promptAccess(toolName, `modify ${subject} lua script`))) return textResult('Access denied by user.')
      const effect = lua()
      if (effect?.type !== 'triggerlua') {
        return textResult(`Error: User must first change the ${isChar ? 'first ' : ''}trigger type to Lua manually.`)
      }
      effect.code = args.code
      await saveCharacterEdit(entity)
      return textResult(`Successfully updated Lua script for ${label}`)
    }
  }
  const isLore = toolName === tools.setLorebook.name || toolName === tools.deleteLorebook.name
  const deleting = toolName === tools.deleteLorebook.name || toolName === tools.deleteRegex.name
  const item = isLore ? 'lorebook entry' : 'regex script'
  const resource = isLore ? (isChar ? 'global lorebook' : 'lorebook') : item
  const action = deleting ? 'delete' : 'add/modify'
  if (!(await promptAccess(toolName, `${action} ${subject} ${resource} (${name})`))) {
    return textResult('Access denied by user.')
  }
  let result: 'missing' | 'deleted' | 'updated' | 'added'
  if (isLore) {
    const entries = isChar ? entity.globalLore : (entity.lorebook ||= [])
    result = deleting ? removeNamed(entries, loreName, name) : upsertLorebook(entries, args)
  } else {
    const scripts = isChar ? (entity.customscript ||= []) : (entity.regex ||= [])
    result = deleting ? removeNamed(scripts, regexName, name) : upsertRegex(scripts, args)
  }
  if (result === 'missing') {
    return textResult(`Error: ${isLore ? 'Lorebook entry' : 'Regex script'} with name "${name}" not found.`)
  }
  await saveCharacterEdit(entity)
  if (result === 'deleted') return textResult(`Successfully deleted ${item} "${name}" from ${label}`)
  if (result === 'added') return textResult(`Successfully added ${item} "${newName || name}" to ${label}`)
  return textResult(`Successfully updated ${item} "${name}" ${isChar ? 'for' : 'in'} ${label}`)
}
