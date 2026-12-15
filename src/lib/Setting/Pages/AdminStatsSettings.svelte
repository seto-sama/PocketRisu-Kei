<script lang="ts">
    import SettingPage from '../../UI/components/SettingPage.svelte'
    import SettingTabs from '../../UI/components/SettingTabs.svelte'
    import NumberInput from '../../UI/components/NumberInput.svelte'
    import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
    import SystemLogsPanel from './SystemLogsPanel.svelte'
    import RequestLogsPanel from './RequestLogsPanel.svelte'
    import UsagePanel from './UsagePanel.svelte'
    import { settingsMenu } from 'src/ts/stores.svelte'
    import { notifyError } from 'src/ts/alert.svelte'
    import { getServerFetchLogs, setServerFetchLogLimit, type RequestLogStorage } from 'src/ts/globalApi.svelte'
    import { language } from 'src/lang'

    let requestLogsRevision = $state(0)
    const MB = 1024 * 1024
    let requestStorage = $state<RequestLogStorage | null>(null)
    let requestLimitMB = $state<number | undefined>()
    let requestLimitSaving = $state(false)
    let requestStorageError = $state<string | null>(null)

    function applyRequestStorage(storage: RequestLogStorage | null) {
        requestStorage = storage
        requestLimitMB = storage ? storage.maxBytes / MB : undefined
    }

    async function loadRequestStorage() {
        requestStorageError = null
        try {
            applyRequestStorage((await getServerFetchLogs({ limit: 1 })).storage)
        } catch (err) {
            requestStorageError = err instanceof Error ? err.message : String(err)
        }
    }

    async function saveRequestLimit(value: number | undefined) {
        if (value === undefined || !requestStorage) return
        const previousLimit = requestStorage.maxBytes / MB
        requestLimitSaving = true
        try {
            applyRequestStorage(await setServerFetchLogLimit(Math.round(value * MB)))
            requestLogsRevision += 1
        } catch (err) {
            requestLimitMB = previousLimit
            notifyError(language.backupSnapshotLimitsFailed, {
                description: err instanceof Error ? err.message : String(err),
                source: 'request-logs-page',
            })
        } finally {
            requestLimitSaving = false
        }
    }
</script>

{#snippet requestLogSettings()}
    <SettingLayout
        variant="row"
        title={language.requestLogsStorage}
        description={requestStorageError ??
            (requestStorage
                ? language.requestLogsStorageUsage(
                      Number((requestStorage.currentBytes / MB).toFixed(1)),
                      requestStorage.maxBytes / MB,
                  )
                : language.systemLogsLoading)}
        className="border-0 py-0"
    >
        {#snippet control()}
            {#if requestStorage}
                <div class="flex items-center gap-2">
                    <NumberInput
                        className="w-24"
                        size="sm"
                        min={requestStorage.minBytes / MB}
                        step={1}
                        bind:value={requestLimitMB}
                        disabled={requestLimitSaving}
                        ariaLabel={language.backupSnapshotLimitsBytes}
                        onCommit={saveRequestLimit}
                    />
                    <span class="text-subtext text-xs shrink-0">MB</span>
                </div>
            {/if}
        {/snippet}
    </SettingLayout>
    <p class="text-xs text-subtext mt-2">{language.help.requestLogsStorageDesc}</p>
{/snippet}

<SettingPage title={language.adminAndStats}>
    <SettingTabs
        tabs={[
            { label: language.systemLogs, value: 0 },
            {
                label: language.requestLogs,
                value: 1,
                contextMenu: requestLogSettings,
                onContextMenuOpen: loadRequestStorage,
            },
            { label: language.usage, value: 2 },
        ]}
        bind:selected={settingsMenu.adminStats}
    />

    {#if settingsMenu.adminStats === 0}
        <SystemLogsPanel />
    {:else if settingsMenu.adminStats === 1}
        <RequestLogsPanel revision={requestLogsRevision} />
    {:else if settingsMenu.adminStats === 2}
        <UsagePanel />
    {/if}
</SettingPage>
