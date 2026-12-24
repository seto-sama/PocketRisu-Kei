import { textResult, tool, type MCPToolContext } from '../internalmcp'
import type { character } from 'src/ts/storage/database.svelte'
import { accessTools, handleAccess, promptAccess, saveCharacterEdit } from './accessTools'
import { DBState } from 'src/ts/stores.svelte'
import { pickHashRand } from 'src/ts/util'
import { type MCPTool, MCPToolHandler, type RPCToolCallContent } from '../mcplib'
import { getCharacter, characterNotFound, page, type RisuAccessArgs } from './utils'

const editableFields = {
  name: 'name',
  greeting: 'firstMessage',
  description: 'desc',
  replaceGlobalNote: 'replaceGlobalNote',
  alternateGreetings: 'alternateGreetings',
  backgroundEmbedding: 'backgroundHTML',
} as const
const readableFields = { ...editableFields, id: 'chaId' } as const
const shared = accessTools('character', {
  alternateGreetings: { items: { type: 'string' }, type: 'array' },
  backgroundEmbedding: { type: 'string' },
  description: { type: 'string' },
  greeting: { type: 'string' },
  name: { type: 'string' },
  replaceGlobalNote: { type: 'string' },
})

const assetName = ([name, path, ext]: string[]) => name || 'Unnamed ' + pickHashRand(5515, path + ext)

export class CharacterHandler extends MCPToolHandler {
  getTools(): MCPTool[] {
    const { id } = shared
    return [
      shared.getInfo,
      shared.listLorebooks,
      shared.getLorebook,
      shared.setInfo,
      shared.setLorebook,
      shared.deleteLorebook,
      shared.getRegex,
      shared.setRegex,
      shared.deleteRegex,
      tool('risu-get-character-additional-assets', 'Get additional assets from a Risuai character.', { id }, ['id']),
      shared.getLua,
      shared.setLua,
      tool(
        'risu-delete-character-additional-assets',
        'Delete an additional asset from a Risuai character.',
        { assetName: { description: 'The name of the asset to delete.', type: 'string' }, id },
        ['assetName', 'id'],
      ),
      tool(
        'risu-list-characters',
        'List all Risuai characters.',
        {
          count: {
            default: 100,
            description: 'The maximum number of characters to return.',
            type: 'integer',
          },
          offset: { description: 'The number of characters to skip for pagination.', type: 'integer' },
        },
        [],
      ),
    ]
  }
  async handle(
    toolName: string,
    args: RisuAccessArgs,
    { character }: MCPToolContext,
  ): Promise<RPCToolCallContent[] | null> {
    if (toolName === 'risu-list-characters') return this.listCharacters(args.count, args.offset)
    if (!toolName.includes('-character-')) return null
    const id = args.id || character?.chaId
    const char = getCharacter(id)
    if (!char) return characterNotFound(id)
    switch (toolName) {
      case 'risu-get-character-info':
        return this.getCharacterInfo(char, args.fields)
      case 'risu-set-character-info':
        return this.setCharacterInfo(char, args.data)
      case 'risu-get-character-additional-assets':
        return this.getCharacterAdditionalAssets(char)
      case 'risu-delete-character-additional-assets':
        return this.deleteCharacterAdditionalAssets(char, args.assetName)
    }
    return handleAccess(shared, toolName, args, () => char, characterNotFound)
  }
  async getCharacterInfo(char: character, fields: readonly string[]): Promise<RPCToolCallContent[]> {
    const response: Record<string, unknown> = {}
    for (const field of fields) {
      if (Object.hasOwn(readableFields, field)) {
        const realField = readableFields[field as keyof typeof readableFields]
        response[field] = char[realField]
      } else {
        return textResult(
          `Error: Field ${field} does not exist on character ${char.chaId} or it isn't allowed to be accessed.`,
        )
      }
    }
    return textResult(JSON.stringify(response))
  }
  async setCharacterInfo(char: character, data: Record<string, unknown>): Promise<RPCToolCallContent[]> {
    if (!(await promptAccess('risu-set-character-info', `modify character (${char.name}) information`))) {
      return textResult('Access denied by user.')
    }
    const patch: Partial<character> = {}
    for (const [field, value] of Object.entries(data)) {
      if (!Object.hasOwn(editableFields, field)) {
        return textResult(
          `Error: Field ${field} does not exist on character ${char.chaId} or it isn't allowed to be modified.`,
        )
      }
      const key = editableFields[field as keyof typeof editableFields]
      if (key === 'alternateGreetings' && Array.isArray(value) && value.every(item => typeof item === 'string')) {
        patch[key] = value
      } else if (key !== 'alternateGreetings' && typeof value === 'string') {
        patch[key] = value
      } else return textResult(`Error: Invalid value for field ${field}.`)
    }
    Object.assign(char, patch)
    await saveCharacterEdit(char)
    return textResult(`Successfully updated character ${char.name || char.chaId}`)
  }
  async getCharacterAdditionalAssets(char: character): Promise<RPCToolCallContent[]> {
    const assets = (char.additionalAssets || []).map(asset => ({
      name: assetName(asset),
      path: asset[1],
      ext: asset[2],
    }))
    return textResult(JSON.stringify(assets))
  }
  async deleteCharacterAdditionalAssets(char: character, name: string): Promise<RPCToolCallContent[]> {
    if (
      !(await promptAccess(
        'risu-delete-character-additional-assets',
        `delete character (${char.name}) additional asset (${name})`,
      ))
    ) {
      return textResult('Access denied by user.')
    }
    char.additionalAssets ||= []
    const assetIndex = char.additionalAssets.findIndex(asset => assetName(asset) === name)
    if (assetIndex === -1) return textResult(`Error: Additional asset with name "${name}" not found.`)
    char.additionalAssets.splice(assetIndex, 1)
    await saveCharacterEdit(char)
    return textResult(`Successfully deleted additional asset "${name}" from character ${char.name || char.chaId}`)
  }
  async listCharacters(count: number = 100, offset: number = 0): Promise<RPCToolCallContent[]> {
    const characters = page(DBState.db.characters, count, offset).map(char => ({
      id: char.chaId,
      name: char.name || 'Unnamed',
      type: char.type,
    }))
    return textResult(JSON.stringify(characters))
  }
}
