import type { loreBook } from '../storage/database.svelte'

export function updateLorebooks(book: loreBook[]) {
    return book.map(v => {
        v.bookVersion ??= 1
        if (v.bookVersion >= 2) {
            return v
        }
        if (v.activationPercent) {
            const perc = v.activationPercent
            v.activationPercent = null

            v.content = `@@probability ${perc}\n${v.content}`
        }
        v.content = v.content
            .replace(/@@@?end/g, '@@depth 0')
            .replace(/\<(char|bot)\>/g, '{{char}}')
            .replace(/\<(user)\>/g, '{{user}}')
        v.bookVersion = 2
        return v
    })
}
