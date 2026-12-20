import { apiStructureTool, apiToolGroups, searchTool } from '../../../shared/assistantTool.mjs'
import type { ModelPreset } from '../preset/types'
import type { MCPTool } from '../process/mcp/mcplib'
import type { requestDataArgument } from '../process/request/request'
import { getModelPresetMetadata } from '../process/models/modelString'
import { requestModelPresetData } from '../process/request/request'
import { collectStreamingText } from '../process/request/shared'

function presetTools(vision: boolean, execute: requestDataArgument['localToolHandler']) {
  if (!execute) return { tools: [] }
  const groups = new Map(Object.entries(apiToolGroups(vision)))
  const catalog = Array.from(groups, ([group, tools]) => `${group} (${tools.map(t => t.name).join(', ')})`)
  const load = {
    name: 'load_tools',
    description:
      'Enable groups from the next call until this turn ends. ' +
      catalog.join(', ') +
      (vision
        ? '. For chat image questions, load image and read_structure history together, then call view_inlay before answering. Default to the latest relevant image.'
        : '. This model cannot view images.'),
    inputSchema: {
      type: 'object',
      properties: { groups: { type: 'array', items: { type: 'string', enum: [...groups.keys()] } } },
      required: ['groups'],
      additionalProperties: false,
    },
  }
  function convert(tool: { name: string; description: string; parameters: Record<string, unknown> }): MCPTool {
    return { name: tool.name, description: tool.description, inputSchema: tool.parameters }
  }
  const tools = [convert(apiStructureTool), convert(searchTool), load]
  return {
    tools,
    async localToolHandler(name: string, args: unknown) {
      if (name !== load.name) return execute(name, args)
      const requested = (args as { groups?: unknown })?.groups
      if (!Array.isArray(requested) || !requested.length || requested.some(key => !groups.has(key))) {
        return 'Choose one or more groups from ' + [...groups.keys()].join(', ')
      }
      for (const key of requested) {
        for (const tool of groups.get(key)) {
          if (!tools.some(t => t.name === tool.name)) tools.push(convert(tool))
        }
      }
      return 'Groups enabled. Continue with the requested tools.'
    },
  }
}

export async function askPreset(
  preset: ModelPreset,
  instructions: string,
  messages: { role: 'assistant' | 'user'; content: string; images?: string[] }[],
  localToolHandler: requestDataArgument['localToolHandler'],
  signal: AbortSignal,
  update: (text: string) => void,
) {
  const vision = getModelPresetMetadata(preset).vision
  if (!vision && messages.some(message => message.images?.length)) throw new Error('This model cannot take images')
  const result = await requestModelPresetData(
    {
      formated: [
        { role: 'system', content: instructions },
        ...messages.map(({ images, ...message }) =>
          images?.length
            ? { ...message, multimodals: images.map(base64 => ({ type: 'image' as const, base64 })) }
            : message,
        ),
      ],
      bias: {},
      ...presetTools(vision, localToolHandler),
      onToolStep: update,
      rememberToolUsage: false,
      noMultiGen: true,
      useStreaming: false,
      blockPlugins: true,
    },
    preset,
    'otherAx',
    signal,
  )
  signal.throwIfAborted()
  if (result.type === 'fail') throw new Error(result.result)
  if (result.type === 'streaming') return collectStreamingText(result.result, update, signal)
  if (result.type === 'multiline') return result.result.map(([, text]) => text).join('\n')
  return result.result
}
