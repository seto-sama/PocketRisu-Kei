<script lang="ts">
    import { TrashIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import { removeWithUndo } from 'src/ts/listUndo'
    import IconButton from './IconButton.svelte'

    let {
        value,
        target,
        undoLists,
        onRemove,
        disabled = false,
        className = 'ml-auto',
    }: {
        value: unknown[]
        target: string
        undoLists?: unknown[][]
        onRemove?: () => void
        disabled?: boolean
        className?: string
    } = $props()

    function removeAll() {
        const list = value
        void removeWithUndo(
            undoLists ?? [list],
            onRemove ??
                (() => {
                    list.splice(0)
                }),
            language.allItemsDeleted,
            language.deleteAllConfirm(target),
            { confirm: true },
        )
    }
</script>

<IconButton
    {className}
    tone="destructive"
    title={language.deleteAll}
    aria-label={language.deleteAll}
    disabled={disabled || value.length === 0}
    onclick={removeAll}
>
    <TrashIcon />
</IconButton>
