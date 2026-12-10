<script lang="ts">
    import { ChevronRightIcon } from "@lucide/svelte";
    import Button from "./Button.svelte";
    import { contextAction } from "src/ts/gui/longtouch";
    import type { ButtonVariant } from "./Button.types";

    interface Props {
        label: string;
        activeName: string;
        onManage: () => void;
        onContextMenu?: (event: MouseEvent) => void;
        compact?: boolean;
        disabled?: boolean;
        variant?: ButtonVariant;
        className?: string;
    }

    let {
        label,
        activeName,
        onManage,
        onContextMenu,
        compact = false,
        disabled = false,
        variant = 'secondary',
        className = '',
    }: Props = $props();

    function handleKeydown(e: KeyboardEvent) {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onManage();
        }
    }
</script>

{#if compact}
    <Button
        {variant}
        size="sm"
        className={`h-8 w-(--risu-control-width) min-w-0 justify-start ${className}`}
        aria-label={`${label}: ${activeName}`}
        {disabled}
        onclick={onManage}
        {@attach onContextMenu && contextAction(onContextMenu)}
    >
        <span class="truncate text-sm grow text-left">{activeName}</span>
        <ChevronRightIcon class="shrink-0 text-subtext" />
    </Button>
{:else}
    <div
        role="button"
        tabindex="0"
        aria-label={`${label}: ${activeName}`}
        onclick={onManage}
        {@attach onContextMenu && contextAction(onContextMenu)}
        onkeydown={handleKeydown}
        class="w-full flex items-center gap-3 bg-darkbg border border-darkborderc rounded-md px-3 py-2.5 mb-4 cursor-pointer risu-interactive-surface transition-colors"
    >
        <div class="flex flex-col min-w-0 grow">
            <span class="text-xs text-subtext">{label}</span>
            <span class="text-sm text-maintext truncate">{activeName}</span>
        </div>
        <ChevronRightIcon size={18} class="shrink-0 text-subtext" />
    </div>
{/if}
