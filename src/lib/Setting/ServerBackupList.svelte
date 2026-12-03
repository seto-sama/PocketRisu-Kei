<script lang="ts">
    import { onDestroy } from 'svelte';
    import EmptyState from "src/lib/UI/components/EmptyState.svelte";
    import { getCurrentLocale, language } from "src/lang";
    import { alertConfirm, alertConfirmMulti, alertError, alertWait, alertProgress, notifySuccess, notifyError } from "src/ts/alert.svelte";
    import { forageStorage } from "src/ts/globalApi.svelte";
    import { RotateCcwIcon, DownloadIcon, TrashIcon } from "@lucide/svelte";
    import SettingLayout from "src/lib/Setting/Wrappers/SettingLayout.svelte";
    import IconButton from "../UI/components/IconButton.svelte";
    import IconButtonGroup from "../UI/components/IconButtonGroup.svelte";
    import InlineRenameAction from "../UI/components/InlineRenameAction.svelte";
    import Button from "../UI/components/Button.svelte";
    import BackupNoteEditor from "src/lib/Setting/BackupNoteEditor.svelte";
    import { updateBackupNote } from "src/ts/drive/backupNotes";
    import { finishBackupRestore } from "src/ts/drive/backuplocal";
    import type { ServerBackupEntry } from "src/ts/storage/nodeStorage";

    const PAGE_SIZE = 20;

    interface Props {
        onChange?: () => void;
    }
    let { onChange }: Props = $props();

    let backups = $state<ServerBackupEntry[]>([]);
    let loading = $state(true);
    let loaded = $state(false);
    let shown = $state(PAGE_SIZE);
    let activeLoad: AbortController | null = null;
    let noteEditorOpen = $state(false);
    let noteEditorBackup = $state<ServerBackupEntry | null>(null);
    const displayedBackups = $derived(backups.slice(0, shown));
    const remaining = $derived(Math.max(0, backups.length - shown));

    function formatBytes(bytes: number): string {
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
        return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }

    export async function loadBackups() {
        activeLoad?.abort();
        const controller = new AbortController();
        activeLoad = controller;
        loading = true;
        loaded = false;
        backups = [];
        shown = PAGE_SIZE;
        noteEditorOpen = false;
        noteEditorBackup = null;
        try {
            await forageStorage.listServerBackups((backup) => {
                backups.push(backup);
            }, controller.signal);
            loaded = true;
        } catch (error) {
            if (!controller.signal.aborted) {
                notifyError(error instanceof Error ? error.message : 'Failed to load backups');
            }
        } finally {
            if (activeLoad === controller) {
                loading = false;
                activeLoad = null;
            }
        }
    }

    onDestroy(() => activeLoad?.abort());

    async function chooseRestore(backup: ServerBackupEntry) {
        const selected = await alertConfirmMulti(language.serverBackupRestoreMenuTitle, [
            language.serverBackupLoadBackup,
            language.serverBackupRestoreAssets,
        ]);
        if (selected === 0) {
            await restoreBackup(backup);
        } else if (selected === 1) {
            await restoreAssets(backup);
        }
    }

    async function restoreBackup(backup: ServerBackupEntry) {
        if (!(await alertConfirm(language.backupLoadConfirm))) return;
        if (!(await alertConfirm(language.backupLoadConfirm2))) return;
        alertWait(language.serverBackupRestoring, language.serverBackupLoadBackup);
        try {
            const result = await forageStorage.restoreServerBackup(backup.filename, (bytes, totalBytes) => {
                if (totalBytes > 0) {
                    alertProgress(
                        language.serverBackupRestoring,
                        bytes / totalBytes * 100,
                        { title: language.serverBackupLoadBackup },
                    );
                }
            });
            await finishBackupRestore(result);
        } catch (error) {
            alertError(error instanceof Error ? error.message : 'Restore failed');
        }
    }

    async function restoreAssets(backup: ServerBackupEntry) {
        alertWait(language.serverBackupAssetsRestoring, language.serverBackupRestoreAssets);
        try {
            const result = await forageStorage.restoreMissingServerBackupAssets(
                backup.filename,
                (bytes, totalBytes) => {
                    if (totalBytes > 0) {
                        alertProgress(
                            language.serverBackupAssetsRestoring,
                            bytes / totalBytes * 100,
                            { title: language.serverBackupRestoreAssets },
                        );
                    }
                },
            );
            notifySuccess(language.serverBackupAssetsRestoreSuccess(
                result.assetsRestored,
                result.assetsUnavailable,
            ));
        } catch (error) {
            alertError(error instanceof Error ? error.message : 'Asset restore failed');
        }
    }

    async function downloadBackup(backup: ServerBackupEntry) {
        try {
            await forageStorage.downloadServerBackup(backup.filename);
            notifySuccess(language.browserDownloadStarted);
        } catch (error) {
            notifyError(error instanceof Error ? error.message : 'Download failed');
        }
    }

    async function deleteBackup(backup: ServerBackupEntry) {
        if (!(await alertConfirm(language.serverBackupDeleteConfirm(backup.filename)))) return;
        try {
            await forageStorage.deleteServerBackup(backup.filename);
            backups = backups.filter(b => b.filename !== backup.filename);
            notifySuccess(language.serverBackupDeleteSuccess);
            onChange?.();
        } catch (error) {
            alertError(error instanceof Error ? error.message : 'Delete failed');
        }
    }

    function openNoteEditor(backup: ServerBackupEntry) {
        noteEditorBackup = backup;
        noteEditorOpen = true;
    }

    async function saveNote(value: string) {
        if (!noteEditorBackup) return;
        noteEditorBackup.note = await updateBackupNote('server', noteEditorBackup.filename, value);
        backups = [...backups];
    }

    loadBackups();
</script>

<div role="status" aria-busy={loading} class="flex items-center mb-3 p-2 border border-darkborderc/50 rounded-md bg-lightbg/50">
    <span class="text-subtext text-xs leading-relaxed">
        {#if loading}
            {language.serverBackupLoading}
        {:else if loaded}
            {language.backupServerSummary(backups.length, backups.reduce((total, backup) => total + backup.size, 0))}
        {:else}
            —
        {/if}
    </span>
</div>
{#if loaded && !loading && backups.length === 0}
    <EmptyState title={language.serverBackupEmpty} description="" layout="section" density="compact" />
{:else if backups.length > 0}
    <SettingLayout variant="list">
        {#each displayedBackups as backup (backup.filename)}
            <SettingLayout variant="item" inlineRenameRow className="text-maintext">
                <div class="flex flex-col min-w-0 flex-1">
                    <span class="truncate text-sm text-maintext">{backup.note || language.backupNoteEmpty}</span>
                    <span class="flex flex-wrap items-center gap-x-1 text-xs text-subtext tabular-nums">
                        <span>{new Date(backup.createdAt).toLocaleString(getCurrentLocale())}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(backup.size)}</span>
                    </span>
                </div>
                {#snippet control()}
                    <IconButtonGroup>
                        {#if !loading}
                            <InlineRenameAction title={language.backupNoteEdit} onclick={() => openNoteEditor(backup)} />
                        {/if}
                        <IconButton title={language.serverBackupRestore} aria-label={language.serverBackupRestore}
                            onclick={() => chooseRestore(backup)}>
                            <RotateCcwIcon />
                        </IconButton>
                        <IconButton title={language.serverBackupDownload} aria-label={language.serverBackupDownload}
                            onclick={() => downloadBackup(backup)}>
                            <DownloadIcon />
                        </IconButton>
                        <IconButton tone="destructive" title={language.serverBackupDelete} aria-label={language.serverBackupDelete} disabled={loading}
                            onclick={() => deleteBackup(backup)}>
                            <TrashIcon />
                        </IconButton>
                    </IconButtonGroup>
                {/snippet}
            </SettingLayout>
        {/each}
    </SettingLayout>
    {#if remaining > 0}
        <div class="flex justify-center mt-3">
            <Button variant="outline" size="sm" onclick={() => shown += PAGE_SIZE}>
                {language.systemLogsLoadMore}
            </Button>
        </div>
    {/if}
{/if}

<BackupNoteEditor
    bind:open={noteEditorOpen}
    value={noteEditorBackup?.note ?? ''}
    onSave={saveNote}
/>
