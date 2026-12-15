<script lang="ts">
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import { language } from 'src/lang'
    import { writeSystemClipboard } from 'src/ts/clipboard/keiClipboard.svelte'
    import SettingPage from '../../UI/components/SettingPage.svelte'
    import { forageStorage } from 'src/ts/globalApi.svelte'
    import { getSyncClientId } from 'src/ts/storage/nodeStorage'
    import { alertConfirm, alertError } from 'src/ts/alert.svelte'
    import Tooltip from '../../UI/components/Tooltip.svelte'
    import Button from '../../UI/components/Button.svelte'
    import Input from '../../UI/components/Input.svelte'
    import Alert from '../../UI/components/Alert.svelte'
    import {
        LoaderCircleIcon,
        CopyIcon,
        CheckIcon,
        DownloadIcon,
        TriangleAlertIcon,
        InfoIcon,
        MonitorIcon,
        SmartphoneIcon,
    } from '@lucide/svelte'
    import { renderSVG } from 'uqr'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import { pwaInstallState, requestPwaInstall } from 'src/ts/pwaInstall.svelte'

    type ActiveDevice = {
        id: string
        device: { name: string; type: 'desktop' | 'mobile' }
        createdAt: number
        lastSeenAt: number
        current: boolean
    }

    let status = $state<'loading' | 'disabled' | 'off' | 'downloading' | 'starting' | 'running' | 'error'>('loading')
    let tunnelUrl = $state<string | null>(null)
    let tunnelError = $state<string | null>(null)
    let qrDataUrl = $derived(
        tunnelUrl
            ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderSVG(tunnelUrl, { border: 2, ecc: 'M' }))}`
            : null,
    )
    let copied = $state(false)
    let platform = $state<string | null>(null)
    let pollTimer: ReturnType<typeof setInterval> | null = null
    let devicePollTimer: ReturnType<typeof setInterval> | null = null
    let activeDevices = $state<ActiveDevice[]>([])
    let devicesLoading = $state(true)

    async function authHeaders() {
        const auth = await forageStorage.createAuth()
        return {
            'risu-auth': auth,
            'x-sync-client-id': getSyncClientId(),
        }
    }

    async function fetchStatus() {
        try {
            const res = await fetch('/api/tunnel/status', { headers: await authHeaders() })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            const data = await res.json()

            platform = data.platform ?? null
            if (data.disabled) {
                status = 'disabled'
            } else {
                status = data.status
                tunnelUrl = data.url
                tunnelError = data.error

                if ((data.status === 'starting' || data.status === 'downloading') && !pollTimer) {
                    pollTimer = setInterval(fetchStatus, 2000)
                } else if (data.status !== 'starting' && data.status !== 'downloading' && pollTimer) {
                    clearInterval(pollTimer)
                    pollTimer = null
                }
            }
        } catch {
            if (status === 'loading') status = 'error'
            tunnelError = 'Failed to connect to server'
            if (pollTimer) {
                clearInterval(pollTimer)
                pollTimer = null
            }
        }
    }

    async function fetchActiveDevices() {
        try {
            const res = await fetch('/api/auth/active-devices', { headers: await authHeaders() })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            activeDevices = (await res.json()).devices ?? []
        } catch {
            activeDevices = []
        } finally {
            devicesLoading = false
        }
    }

    async function revokeSession(session: ActiveDevice) {
        if (!(await alertConfirm(language.sessionRevokeConfirm))) return
        try {
            const res = await fetch(`/api/auth/active-devices/${session.id}`, {
                method: 'DELETE',
                headers: await authHeaders(),
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            if (session.current) location.reload()
            else await fetchActiveDevices()
        } catch (error) {
            alertError(error)
        }
    }

    async function setTunnelActive(active: boolean) {
        return fetch('/api/tunnel/status', {
            method: 'PUT',
            headers: { ...(await authHeaders()), 'content-type': 'application/json' },
            body: JSON.stringify({ active }),
        })
    }

    async function startTunnel() {
        status = 'starting'
        tunnelError = null
        try {
            const res = await setTunnelActive(true)
            if (!res.ok) {
                const data = await res.json().catch(() => ({ error: 'Unknown error' }))
                throw new Error(data.error)
            }
            const data = await res.json()
            if (data.status === 'downloading') status = 'downloading'
            if (pollTimer) clearInterval(pollTimer)
            pollTimer = setInterval(fetchStatus, 2000)
        } catch (e: any) {
            status = 'error'
            tunnelError = e.message
        }
    }

    async function stopTunnel() {
        if (!(await alertConfirm(language.remoteAccessCloseConfirm))) return
        try {
            await setTunnelActive(false)
        } catch {}
        status = 'off'
        tunnelUrl = null
        tunnelError = null
        if (pollTimer) {
            clearInterval(pollTimer)
            pollTimer = null
        }
    }

    async function copyUrl() {
        if (!tunnelUrl) return
        try {
            await writeSystemClipboard(tunnelUrl)
            copied = true
            setTimeout(() => {
                copied = false
            }, 2000)
        } catch {}
    }

    $effect(() => {
        fetchStatus()
        fetchActiveDevices()
        devicePollTimer = setInterval(fetchActiveDevices, 5000)
        return () => {
            if (pollTimer) {
                clearInterval(pollTimer)
                pollTimer = null
            }
            if (devicePollTimer) {
                clearInterval(devicePollTimer)
                devicePollTimer = null
            }
        }
    })
</script>

<SettingPage title={language.connectionManagement}>
    <SettingLayout variant="panel">
        <div class="flex items-center gap-2 text-maintext mb-3">
            <MonitorIcon size={16} />
            <span class="font-medium">{language.deviceList}</span>
        </div>

        <p class="text-subtext text-sm mb-3">{language.sessionDescription}</p>
        {#if !devicesLoading && activeDevices.length === 0}
            <EmptyState title={language.deviceListEmpty} description="" layout="section" density="compact" />
        {:else if !devicesLoading}
            <div
                class="flex flex-col divide-y divide-darkborderc/60 border border-darkborderc rounded-md overflow-hidden"
            >
                {#each activeDevices as session (session.id)}
                    <div class="flex items-center gap-3 px-4 py-3 bg-lightbg/30">
                        <div class="text-maintext shrink-0">
                            {#if session.device.type === 'mobile'}
                                <SmartphoneIcon size={20} />
                            {:else}
                                <MonitorIcon size={20} />
                            {/if}
                        </div>
                        <div class="flex flex-1 flex-wrap items-center gap-2 min-w-0">
                            <Tooltip>
                                {#snippet trigger(props)}
                                    <button {...props} type="button" class="text-maintext truncate cursor-help">
                                        {session.device.name === 'Unknown device'
                                            ? language.sessionUnknownDevice
                                            : session.device.name}
                                    </button>
                                {/snippet}
                                <div>{language.sessionLoginTime} {new Date(session.createdAt).toLocaleString()}</div>
                                <div>{language.sessionLastAccess} {new Date(session.lastSeenAt).toLocaleString()}</div>
                            </Tooltip>
                            {#if session.current}
                                <span
                                    class="text-xs text-subtext bg-darkbg border border-darkborderc rounded px-1.5 py-0.5 shrink-0"
                                >
                                    {language.sessionCurrentDevice}
                                </span>
                            {/if}
                        </div>
                        <Button variant="outline" size="sm" onclick={() => revokeSession(session)}>
                            {language.sessionRevoke}
                        </Button>
                    </div>
                {/each}
            </div>
        {/if}
    </SettingLayout>

    <SettingLayout variant="panel">
        <div class="flex items-center gap-2 text-maintext mb-3">
            <SmartphoneIcon size={16} />
            <span class="font-medium">{language.remoteAccess}</span>
        </div>
        <p class="text-subtext text-sm leading-relaxed mb-3">{language.help.remoteAccessDesc}</p>

        {#if platform === 'android'}
            <Alert variant="destructive">
                {#snippet icon()}<TriangleAlertIcon />{/snippet}
                {language.remoteAccessTermuxWarning}
            </Alert>
        {:else if status === 'disabled'}
            <div class="text-sm text-warning">{language.remoteAccessDisabled}</div>
        {:else if status === 'off'}
            <div class="flex justify-end">
                <Button variant="outline" onclick={startTunnel}>
                    <SmartphoneIcon />
                    {language.remoteAccessOpen}
                </Button>
            </div>
        {:else if status === 'downloading'}
            <div class="flex items-center gap-3 py-2 text-subtext">
                <DownloadIcon class="animate-pulse" size={20} />
                <span>{language.remoteAccessDownloading}</span>
            </div>
        {:else if status === 'starting'}
            <div class="flex items-center gap-3 py-2 text-subtext">
                <LoaderCircleIcon class="animate-spin" size={20} />
                <span>{language.remoteAccessStarting}</span>
            </div>
        {:else if status === 'running' && tunnelUrl}
            <div class="flex flex-col items-center gap-4 rounded-md p-4 border border-darkborderc/60">
                {#if qrDataUrl}
                    <img src={qrDataUrl} alt="QR Code" class="rounded-lg" width="200" height="200" />
                    <p class="text-sm text-subtext">{language.remoteAccessQrHint}</p>
                {/if}

                <div class="flex items-center gap-2 w-full max-w-md">
                    <Input type="text" readonly value={tunnelUrl ?? ''} className="flex-1 select-all" />
                    <Button variant="outline" size="icon" onclick={copyUrl} aria-label={language.remoteAccessCopyUrl}>
                        {#if copied}
                            <CheckIcon />
                        {:else}
                            <CopyIcon />
                        {/if}
                    </Button>
                </div>

                <Alert variant="destructive" className="w-full max-w-md">
                    {#snippet icon()}<TriangleAlertIcon />{/snippet}
                    {language.remoteAccessWarning}
                </Alert>

                <Alert variant="info" className="w-full max-w-md">
                    {#snippet icon()}<InfoIcon />{/snippet}
                    {language.remoteAccessInfo}
                </Alert>

                <Button variant="destructive" onclick={stopTunnel} className="mt-2">
                    {language.remoteAccessClose}
                </Button>
            </div>
        {:else if status === 'error'}
            <div class="flex flex-col gap-2">
                <div class="text-sm text-danger">
                    {language.remoteAccessError}{tunnelError ? `: ${tunnelError}` : ''}
                </div>
                <Button variant="outline" size="sm" onclick={startTunnel} className="mt-1 self-start">
                    {language.remoteAccessRetry}
                </Button>
            </div>
        {/if}
    </SettingLayout>

    {#if pwaInstallState.canInstall}
        <SettingLayout variant="panel">
            <div class="flex items-center gap-2 text-maintext mb-3">
                <DownloadIcon size={16} />
                <span class="font-medium">{language.appInstall}</span>
            </div>
            <p class="text-subtext text-sm leading-relaxed mb-3">{language.help.appInstallDesc}</p>

            <div class="flex justify-end">
                <Button variant="outline" onclick={requestPwaInstall}>
                    <DownloadIcon />
                    {language.appInstallAction}
                </Button>
            </div>
        </SettingLayout>
    {/if}
</SettingPage>
