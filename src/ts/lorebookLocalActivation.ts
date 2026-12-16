import type { loreBook } from './storage/database.svelte'

export function deactivateLorebookEntries(books: readonly loreBook[], localLore: loreBook[]) {
    const ids = new Set(books.flatMap(book => (book.id ? [book.id] : [])))
    for (let index = localLore.length - 1; index >= 0; index--) {
        const id = localLore[index].id
        if (id && ids.has(id)) localLore.splice(index, 1)
    }
}
