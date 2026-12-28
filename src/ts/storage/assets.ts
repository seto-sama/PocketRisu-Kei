import { sha256Hex } from 'src/ts/hash'
import { forageStorage } from './client'
import { getAssetUrl } from './assetTransport'

export async function getFileSrc(loc: string) {
  return getAssetUrl(loc)
}

export async function readImage(data: string) {
  return await forageStorage.getItem(data)
}

export async function saveAsset(data: Uint8Array, customId: string = '', fileName: string = '') {
  const id = customId !== '' ? customId : await sha256Hex(data)
  let fileExtension: string = 'png'
  if (fileName) fileExtension = fileName.split('.').pop()
  const form = `assets/${id}.${fileExtension}`
  await forageStorage.setItem(form, data)
  return form
}
