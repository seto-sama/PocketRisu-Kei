import { language } from 'src/lang'
import { DBState } from '../stores.svelte'
import { INLAY_VIEWER_ID_ATTRIBUTE } from '../util/inlayTokens'
import { hiddenImageDataUri, hiddenImageIcon, isSpacerImage } from './hideImages'
import { escapeHtml } from '../util/html'

export type ImageNoticeKind = 'hidden' | 'missingInlay' | 'missingImage'

export const HIDE_ALL_IMAGES_LINK_ATTRIBUTE = 'data-risu-hide-all-images-link'
export const IMAGE_NOTICE_ATTRIBUTE = 'data-risu-image-notice'
const IMAGE_NOTICE_DETAIL_MAX = 160

// Notices can land where markdown still reads emphasis and quotes, so punctuation becomes entities.
function escapeNoticeText(text: string): string {
    return text.replace(/[^\p{L}\p{N} ]/gu, (char) => `&#${char.codePointAt(0)};`)
}

export function imageNoticeHtml(kind: ImageNoticeKind, detail = '', style = ''): string {
    let message: string
    if (kind === 'hidden') {
        const [before = '', after = ''] = language.hideAllImagesNotice.split('{{setting}}')
        const link = `<button type="button" class="x-risu-risu-image-notice-link" ${HIDE_ALL_IMAGES_LINK_ATTRIBUTE}>${escapeNoticeText(language.hideAllImages)}</button>`
        message = escapeNoticeText(before) + link + escapeNoticeText(after)
    } else {
        message = escapeNoticeText(kind === 'missingInlay' ? language.inlayGallery.inlayMissing : language.imageNotFound)
    }
    if (detail.length > IMAGE_NOTICE_DETAIL_MAX) {
        detail = detail.slice(0, IMAGE_NOTICE_DETAIL_MAX) + '\u2026'
    }
    const detailHtml = detail
        ? `<span class="x-risu-risu-image-notice-detail">${escapeNoticeText(detail)}</span>`
        : ''
    const styleAttribute = style ? ` style="${escapeHtml(style)}"` : ''
    return `<span class="x-risu-risu-image-notice" ${IMAGE_NOTICE_ATTRIBUTE}="${kind}"${styleAttribute}>`
        + '<span class="x-risu-risu-image-notice-body">'
        + `<svg class="x-risu-risu-image-notice-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${hiddenImageIcon}</svg>`
        + `<span class="x-risu-risu-image-notice-caption"><span class="x-risu-risu-image-notice-text">${message}</span>${detailHtml}</span>`
        + '</span></span>'
}

export function createImageNotice(kind: ImageNoticeKind, detail = ''): HTMLElement {
    const template = document.createElement('template')
    template.innerHTML = imageNoticeHtml(kind, detail)
    return template.content.firstElementChild as HTMLElement
}

export function createMissingInlayPlaceholder(id: string): HTMLElement {
    const notice = createImageNotice('missingInlay', id)
    notice.setAttribute('data-missing-inlay-id', id)
    return notice
}

export function replaceBrokenChatImage(img: HTMLImageElement) {
    if (img.hasAttribute('data-risu-hidden-image') || img.closest(`[${INLAY_VIEWER_ID_ATTRIBUTE}]`)) return
    const src = img.getAttribute('src') ?? ''
    if (!src || isSpacerImage(src)) return
    const styled = ['class', 'style', 'width', 'height'].some(name => img.hasAttribute(name))
    // A sized or styled image keeps its box so the card layout holds.
    if (!styled) {
        img.replaceWith(createImageNotice('missingImage', src))
        return
    }
    img.removeAttribute('srcset')
    img.setAttribute('data-risu-hidden-image', '')
    img.title = src
    img.src = hiddenImageDataUri(DBState.db?.colorScheme)
}
