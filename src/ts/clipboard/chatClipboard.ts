import { PRODUCT_NAME } from '../branding'
import { getFileSrc } from '../globalApi.svelte'
import { escapeHtml } from '../util/html'
import { copyText, keiClipboardEnabled, writeSystemClipboard } from './keiClipboard.svelte'

const embeddableImageSource = /^(?:https?:|data:|\/)/

// Clipboard HTML must carry pixels inline: pasted targets cannot reach local asset URLs.
async function imageSourceToJpegDataUrl(src: string, quality: number): Promise<string | null> {
    const response = await fetch(new URL(src, window.location.origin))
    if (!response.ok) return null
    const objectUrl = URL.createObjectURL(await response.blob())
    try {
        const image = new Image()
        image.src = objectUrl
        await image.decode()
        const canvas = document.createElement('canvas')
        const context = canvas.getContext('2d')
        if (!context) return null
        canvas.width = image.naturalWidth
        canvas.height = image.naturalHeight
        context.drawImage(image, 0, 0)
        return canvas.toDataURL('image/jpeg', quality)
    } finally {
        URL.revokeObjectURL(objectUrl)
    }
}

interface ChatClipboardContent {
    html: string
    displayName: string
    isUserMessage: boolean
    model?: string
    icon?: string
}

async function formatChatHtml({ html, displayName, isUserMessage, model, icon }: ChatClipboardContent) {
    const root = document.documentElement.style
    const doc = new DOMParser().parseFromString(html, 'text/html')
    for (const mark of doc.querySelectorAll('mark')) {
        const quote = mark.getAttribute('risu-mark')
        if (quote !== 'quote1' && quote !== 'quote2') continue
        const replacement = doc.createElement('div')
        replacement.textContent = mark.textContent
        replacement.style.cssText = `background: transparent; color: ${root.getPropertyValue('--FontColorQuote' + quote.slice(-1))};`
        mark.replaceWith(replacement)
    }
    const styleText = (selector: string, color: string, style = '') => {
        const css = `${style}color: ${root.getPropertyValue('--FontColor' + color)};`
        for (const el of doc.querySelectorAll(selector)) el.setAttribute('style', css)
    }
    styleText('p', 'Standard')
    styleText('em', 'Italic', 'font-style: italic; ')
    styleText('strong', 'Bold', 'font-weight: bold; ')
    styleText('em strong, strong em', 'ItalicBold', 'font-weight: bold; font-style: italic; ')

    const images = new Map<string, string | null>()
    for (const img of doc.querySelectorAll('img')) {
        img.alt = `from ${PRODUCT_NAME}`
        img.style.cssText = 'max-width: 100%; margin: 10px auto; border-radius: 8px; display: block;'
        const url = img.getAttribute('src')
        if (!url || !embeddableImageSource.test(url)) continue
        if (!images.has(url)) images.set(url, await imageSourceToJpegDataUrl(url, 0.6).catch(() => null))
        const data = images.get(url)
        if (data) img.src = data
    }

    let iconDataUrl = ''
    try {
        const src = icon ? await getFileSrc(icon) : ''
        if (src?.startsWith('data:')) iconDataUrl = src
        else if (src && embeddableImageSource.test(src)) iconDataUrl = (await imageSourceToJpegDataUrl(src, 0.9)) ?? ''
    } catch (error) {
        console.error('Icon error:', error)
    }

    return `<div style="font-family: 'Segoe UI', Roboto, Arial, sans-serif; color: ${root.getPropertyValue('--risu-theme-maintext')}; line-height: 1.6; max-width: 600px; margin: 1rem auto; background: ${root.getPropertyValue('--risu-theme-lightbg')}; border-radius: 12px; overflow: hidden;">
<div style="padding: 20px;">
<div style="display: flex; flex-direction: column; align-items: center; margin-bottom: 1rem; text-align: center;">
    ${iconDataUrl ? `<img style="width: 80px; height: 80px; border-radius: 50%; border: 3px solid ${root.getPropertyValue('--risu-theme-darkborderc')}; margin-bottom: 0.75rem; object-fit: cover;" src="${escapeHtml(iconDataUrl)}" alt="profile">` : ''}
    <h3 style="color: ${root.getPropertyValue('--risu-theme-maintext')}; font-weight: 600; font-size: 1.5rem; margin: 0 0 0.5rem 0;">${escapeHtml(displayName)}</h3>
    ${!isUserMessage ? `<span style="display: inline-block; border-radius: 16px; font-size: 0.8rem; padding: 0.25rem 0.75rem; background: ${root.getPropertyValue('--risu-theme-darkbg')}; color: ${root.getPropertyValue('--risu-theme-maintext')}; border: 1px solid ${root.getPropertyValue('--risu-theme-darkborderc')};">${escapeHtml(model || 'AI')}</span>` : ''}
</div>
<div style="border-top: 1px solid ${root.getPropertyValue('--risu-theme-darkborderc')}; padding-top: 1rem;">
    ${doc.body.innerHTML}
</div>
<div style="text-align: center; margin-top: 1rem; padding-top: 0.75rem; border-top: 1px solid ${root.getPropertyValue('--risu-theme-darkborderc')};">
    <span style="font-size: 0.75rem; color: ${root.getPropertyValue('--risu-theme-subtext')}; opacity: 0.7;">From ${PRODUCT_NAME}</span>
</div>
</div>
</div>`
}

export async function copyChatMessage(text: string, render: () => Promise<ChatClipboardContent>) {
    if (keiClipboardEnabled()) {
        await copyText(text)
        return
    }
    if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        try {
            const html = await formatChatHtml(await render())
            await navigator.clipboard.write([
                new ClipboardItem({
                    'text/plain': new Blob([text], { type: 'text/plain' }),
                    'text/html': new Blob([html], { type: 'text/html' }),
                }),
            ])
            return
        } catch {
            // Some browsers only permit plain text writes.
        }
    }
    await writeSystemClipboard(text)
}
