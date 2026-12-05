import type {
    Message,
    MessageGenerationInfo,
    MessagePresetInfo,
    MessageSwipeMetadata,
} from './storage/database.svelte'
import { getActiveSwipeMetadata } from './process/revenant/recovery/chatGenerationTarget'

export interface RequestDiagnosticContext {
    generationInfo: MessageGenerationInfo
    promptInfo?: MessagePresetInfo
    swipeMetadata?: MessageSwipeMetadata
    requestKey: string
    time?: number
    hasSwipeSet: boolean
}

// Legacy swipes cannot reliably map responses to diagnostics; an empty key avoids showing another swipe's log.
export function resolveRequestDiagnosticContext(
    message: Message | undefined,
    fallbackGenerationInfo?: MessageGenerationInfo,
): RequestDiagnosticContext {
    const hasSwipeSet = Array.isArray(message?.swipes)
    if (message && hasSwipeSet) {
        const hasSwipeMetadata = Array.isArray(message.swipeMetadata)
        const swipeMetadata = getActiveSwipeMetadata(message)
        // Legacy message-level diagnostics belong to the newest swipe, regardless of swipeId.
        const isLegacyNewestSwipe = !hasSwipeMetadata
            && (message.swipeId ?? 0) === message.swipes!.length - 1
        const generationInfo = swipeMetadata?.generationInfo
            ?? (isLegacyNewestSwipe
                ? message.generationInfo ?? fallbackGenerationInfo ?? {}
                : {})
        return {
            generationInfo,
            promptInfo: swipeMetadata?.promptInfo
                ?? (isLegacyNewestSwipe ? message.promptInfo : undefined),
            swipeMetadata,
            requestKey: swipeMetadata?.chatId ?? swipeMetadata?.generationInfo?.generationId ?? '',
            time: swipeMetadata?.time ?? (isLegacyNewestSwipe ? message.time : undefined),
            hasSwipeSet: true,
        }
    }

    const generationInfo = fallbackGenerationInfo ?? message?.generationInfo ?? {}
    return {
        generationInfo,
        promptInfo: message?.promptInfo,
        requestKey: generationInfo.generationId ?? message?.chatId ?? '',
        time: message?.time,
        hasSwipeSet: false,
    }
}
