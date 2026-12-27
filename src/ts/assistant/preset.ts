import { apiTools } from '../../../shared/assistantTool.mjs'
import type { ModelPreset } from '../preset/types'
import type { requestDataArgument } from '../process/request/request'
import { getModelPresetMetadata } from '../process/models/modelString'
import { requestModelPresetData } from '../process/request/request'
import { collectStreamingText } from '../process/request/shared'
import type { Message, ToolCall } from './codexStream'

export async function askPreset(
  preset: ModelPreset,
  instructions: string,
  messages: Message[],
  localToolHandler: requestDataArgument['localToolHandler'],
  signal: AbortSignal,
  update: (text: string) => void,
) {
  const vision = getModelPresetMetadata(preset).vision
  if (!vision && messages.some(message => message.images?.length)) throw new Error('This model cannot take images')
  const calls: ToolCall[] = []
  const result = await requestModelPresetData(
    {
      formated: [
        { role: 'system', content: instructions },
        ...messages.map(({ role, content, images, calls: made = [] }) => ({
          role,
          // The request turns these markers back into tool messages.
          content: made.map(call => `<tool_call>${calls.push(call) - 1}</tool_call>`).join('') + content,
          multimodals: images?.map(base64 => ({ type: 'image' as const, base64 })),
        })),
      ],
      bias: {},
      tools: localToolHandler
        ? apiTools(vision).map(({ name, description, parameters }) => ({ name, description, inputSchema: parameters }))
        : [],
      localToolHandler,
      decodeToolCall: async text => {
        const call = calls[Number(/^<tool_call>(\d+)</.exec(text)?.[1])]
        return (
          call && {
            call: { id: call.id, name: call.name, arg: call.args },
            response: [{ type: 'text', text: call.output }],
          }
        )
      },
      onToolStep: update,
      rememberToolUsage: false,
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
  return result.result
}
