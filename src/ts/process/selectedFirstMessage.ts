// Chats keep their greeting number when greetings are edited; a missing one falls back to the default.
export function selectedFirstMessage(
    char: { firstMessage?: string; alternateGreetings?: string[] },
    fmIndex: number | undefined,
): string {
    return char.alternateGreetings?.[fmIndex ?? -1] ?? char.firstMessage ?? ''
}
