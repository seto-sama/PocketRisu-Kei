export interface UpdateInfo {
    currentVersion: string
    latestVersion: string
    hasUpdate: boolean
    releaseNotes: string
}

export const updateState = $state({
    info: null as UpdateInfo | null,
    popup: null as UpdateInfo | null,
})

export async function checkRisuUpdate(): Promise<void> {
    try {
        const res = await fetch('/api/system/update-check')
        if (!res.ok) return
        const data: UpdateInfo = await res.json()
        updateState.info = data
        if (data.hasUpdate) showUpdatePopupOnce(data)
    } catch {}
}

const DISMISSED_KEY = 'pocketRisuKei_dismissedUpdateVersion'

function showUpdatePopupOnce(info: UpdateInfo) {
    const dismissed = localStorage.getItem(DISMISSED_KEY)
    if (dismissed === info.latestVersion) return

    localStorage.setItem(DISMISSED_KEY, info.latestVersion)
    updateState.popup = info
}

export function dismissUpdatePopup() {
    updateState.popup = null
}
