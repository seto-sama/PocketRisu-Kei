import { convertInterfaceToSchemaCore } from './jsonSchemaCore'
import { risuChatParser } from 'src/ts/parser/cbsParser'
import { getDatabase } from 'src/ts/storage/database.svelte'

export function convertInterfaceToSchema(int: string, parse: (text: string) => string = risuChatParser) {
  return convertInterfaceToSchemaCore(int, parse)
}

export function resolveRequestedJSONSchema(
  explicitSchema: string | undefined,
  globalEnabled: boolean,
  globalSchema: string,
): string | undefined {
  if (explicitSchema?.trim()) return explicitSchema
  if (globalEnabled && globalSchema.trim()) return globalSchema
  return undefined
}

export function getGeneralJSONSchema(schema?: string, excludes: string[] = [], parse?: (text: string) => string) {
  const db = getDatabase()

  function process<T>(data: T) {
    const keys = Object.keys(data)
    for (const key of keys) {
      if (excludes.includes(key)) delete data[key]
      if (typeof data[key] === 'object') data[key] = process(data[key])
    }
    return data
  }
  const d = convertInterfaceToSchema(schema ?? db.jsonSchema, parse)
  return process(d)
}
