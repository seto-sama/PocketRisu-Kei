import { risuChatParser } from './cbsParser'
import { parseChatMLCore } from './chatMLCore'

export function parseChatML(data: string) {
    return parseChatMLCore(data, risuChatParser)
}
