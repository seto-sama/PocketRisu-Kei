// A stored value is a bundled preset id, an uploaded asset path, or empty for silence.

import { getFileSrc } from './globalApi.svelte'

import sendSound from '../etc/send.mp3'
import announce from '../etc/sounds/announce.mp3'
import bell from '../etc/sounds/bell.mp3'
import bells from '../etc/sounds/bells.mp3'
import blip from '../etc/sounds/blip.mp3'
import confirm from '../etc/sounds/confirm.mp3'
import correct from '../etc/sounds/correct.mp3'
import digital from '../etc/sounds/digital.mp3'
import doorbell from '../etc/sounds/doorbell.mp3'
import flute from '../etc/sounds/flute.mp3'
import marimba from '../etc/sounds/marimba.mp3'
import ping from '../etc/sounds/ping.mp3'
import pop from '../etc/sounds/pop.mp3'
import positive from '../etc/sounds/positive.mp3'
import reveal from '../etc/sounds/reveal.mp3'

// A zero-frame WAV keeps "disabled" on the same playback path, without per-call-site conditionals.
const silentSound = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA='

/** Object order is the picker display order. */
export const bundledSounds: Record<string, string> = {
    silent: silentSound,
    default: sendSound,
    bell,
    bells,
    blip,
    confirm,
    correct,
    digital,
    doorbell,
    flute,
    marimba,
    ping,
    pop,
    positive,
    reveal,
    announce,
}

export const bundledSoundIds = Object.keys(bundledSounds)

export async function resolveSoundUrl(value: string | undefined): Promise<string> {
    if (!value) {
        return bundledSounds.silent
    }
    if (value.startsWith('assets/')) {
        const url = await getFileSrc(value)
        return url || bundledSounds.default
    }
    return bundledSounds[value] ?? bundledSounds.default
}

function resolveVolume(volume?: number): number {
    const raw = volume ?? 100
    return Math.min(1, Math.max(0, raw / 100))
}

const activeNotificationAudio = new Set<HTMLAudioElement>()

export async function playNotificationSound(value: string | undefined, volume?: number) {
    try {
        const audio = new Audio(await resolveSoundUrl(value))
        audio.volume = resolveVolume(volume)
        const release = () => activeNotificationAudio.delete(audio)
        audio.onended = release
        audio.onerror = release
        activeNotificationAudio.add(audio)
        audio.play().catch(release)
    } catch {
        // Autoplay policy or a missing asset can reject playback.
    }
}

// Single preview channel so picking sounds rapidly never overlaps.
let previewAudio: HTMLAudioElement | null = null

export async function playSoundPreview(value: string | undefined, volume?: number) {
    try {
        const url = await resolveSoundUrl(value)
        if (previewAudio) {
            previewAudio.pause()
            previewAudio = null
        }
        const audio = new Audio(url)
        audio.volume = resolveVolume(volume)
        previewAudio = audio
        const release = () => {
            if (previewAudio === audio) previewAudio = null
        }
        audio.onended = release
        audio.onerror = release
        audio.play().catch(release)
    } catch {
    }
}
