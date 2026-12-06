import { getRisuHub, type hubType } from './characterCards'

export const REALM_PREVIEW_COUNT = 24
const CACHE_DURATION_MS = 60_000

let request: Promise<hubType[]> | undefined
let expiresAt = 0

export function getRealmPreview(): Promise<hubType[]> {
    if (!request || Date.now() >= expiresAt) {
        expiresAt = Infinity
        request = getRisuHub({ search: '', page: 0, nsfw: false, sort: 'recommended' }).then(cards => {
            expiresAt = cards.length ? Date.now() + CACHE_DURATION_MS : 0
            return cards
        })
    }
    return request
}
