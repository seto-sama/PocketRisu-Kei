import { readAvatarImageOrDefault } from '../avatarImage'
import { writePngText } from '../pngChunk'
import { reencodeImage } from '../process/files/inlays'
import type { RisuPersona } from '../storage/databaseTypes'
import { base64ToBytes, bytesToBase64, bytesToUtf8, utf8ToBytes } from '../util/bytes'
import { pngTextEntries } from './pngText'

export type PersonaCard = Pick<RisuPersona, 'name' | 'personaPrompt' | 'note'>

export async function buildPersonaPng({ name, personaPrompt, note, icon }: RisuPersona) {
  const image = await readAvatarImageOrDefault(icon)
  return writePngText(
    await reencodeImage(image),
    'persona',
    bytesToBase64(utf8ToBytes(JSON.stringify({ name, personaPrompt, note }))),
  )
}

export function readPersonaPng(image: Uint8Array): PersonaCard | undefined {
  const [entry] = pngTextEntries(image, ['persona'])
  if (entry?.value) return JSON.parse(bytesToUtf8(base64ToBytes(entry.value)))
}
