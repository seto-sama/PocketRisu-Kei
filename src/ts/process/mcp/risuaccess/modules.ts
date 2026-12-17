import { textResult, tool } from '../internalmcp'
import { accessTools, handleAccess, promptAccess } from './accessTools'
import { page, type RisuAccessArgs } from './utils'
import { DBState } from 'src/ts/stores.svelte'
import { setGlobalModuleEnabled } from 'src/ts/process/moduleSelection'
import { type MCPTool, MCPToolHandler, type RPCToolCallContent } from '../mcplib'

function getModule(id: string) {
  const module = DBState.db.modules.find(m => m.id === id)
  return module?.mcp ? undefined : module
}

const moduleNotFound = (id: string) => textResult(`Error: Module with ID ${id} not found.`)
const editableFields = {
  backgroundEmbedding: { type: 'string' },
  customModuleToggle: { type: 'string' },
  description: { type: 'string' },
  enabled: { type: 'boolean' },
  lowLevelAccess: { type: 'boolean' },
  name: { type: 'string' },
}

const shared = accessTools('module', editableFields)

export class ModuleHandler extends MCPToolHandler {
  getTools(): MCPTool[] {
    return [
      tool(
        'risu-list-modules',
        'List installed Risuai modules (excluding MCP modules).',
        {
          count: {
            default: 100,
            description: 'The maximum number of modules to return.',
            maximum: 100,
            type: 'integer',
          },
          offset: { description: 'The number of modules to skip for pagination.', type: 'integer' },
        },
        [],
      ),
      shared.getInfo,
      shared.setInfo,
      shared.listLorebooks,
      shared.getLorebook,
      shared.setLorebook,
      shared.deleteLorebook,
      shared.getRegex,
      shared.setRegex,
      shared.deleteRegex,
      shared.getLua,
      shared.setLua,
    ]
  }
  async handle(toolName: string, args: RisuAccessArgs): Promise<RPCToolCallContent[] | null> {
    switch (toolName) {
      case 'risu-list-modules':
        return this.listModules(args.count, args.offset)
      case 'risu-get-module-info':
        return this.getModuleInfo(args.id, args.fields)
      case 'risu-set-module-info':
        return this.setModuleInfo(args.id, args.data)
    }
    return handleAccess(shared, toolName, args, getModule, moduleNotFound)
  }
  async listModules(count: number = 100, offset: number = 0): Promise<RPCToolCallContent[]> {
    const modules = DBState.db.modules.filter(m => !m.mcp)
    const enabledModules = new Set(DBState.db.enabledModules || [])
    const slicedModules = page(modules, count, offset)
    const result = slicedModules.map(m => ({
      id: m.id,
      name: m.name,
      description: m.description,
      enabled: enabledModules.has(m.id),
    }))
    return textResult(JSON.stringify(result))
  }
  async getModuleInfo(id: string, fields?: readonly string[]): Promise<RPCToolCallContent[]> {
    const module = getModule(id)
    if (!module) return moduleNotFound(id)
    const enabledModules = new Set(DBState.db.enabledModules || [])
    const defaultFields = ['name', 'description', 'id', 'enabled']
    const targetFields = fields && fields.length > 0 ? fields : defaultFields
    const obj: Record<string, unknown> = {}
    for (const field of targetFields) {
      if (field !== 'id' && !Object.hasOwn(editableFields, field)) continue
      if (field === 'enabled') {
        obj.enabled = enabledModules.has(module.id)
      } else {
        const val = module[field]
        if (val !== undefined) obj[field] = val
      }
    }
    return textResult(JSON.stringify(obj))
  }
  async setModuleInfo(id: string, data: Record<string, unknown>): Promise<RPCToolCallContent[]> {
    const module = getModule(id)
    if (!module) return moduleNotFound(id)
    if (!(await promptAccess('risu-set-module-info', `modify module (${module.name}) information`))) {
      return textResult('Access denied by user.')
    }
    for (const [key, value] of Object.entries(data)) {
      if (!Object.hasOwn(editableFields, key)) continue
      if (key === 'enabled') {
        setGlobalModuleEnabled(DBState.db, id, Boolean(value))
      } else {
        module[key] = value
      }
    }
    return textResult(`Successfully updated module ${module.name || id}`)
  }
}
