import { DBState } from '../../stores.svelte'
import { needsImageCompression } from '../imageType'
import { doLossyCompression } from './lossyCompression'

export async function compressImage(data: Uint8Array) {
    return DBState.db.imageCompression && needsImageCompression(data) ? doLossyCompression(data) : data
}
