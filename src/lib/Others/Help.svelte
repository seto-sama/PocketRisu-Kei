<script module lang="ts">
    export const helpTooltipClass = '[&_p]:m-0 [&_p+p]:mt-2 [&_ul]:my-2 [&_ul]:pl-4 [&_ul]:list-disc [&_ol]:my-2 [&_ol]:pl-4 [&_ol]:list-decimal [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:whitespace-pre-wrap [&_code]:break-words';
</script>

<script lang="ts">
    import { TriangleAlertIcon, CircleQuestionMarkIcon } from "@lucide/svelte";
    import { language } from "src/lang";
    import { parseMarkdownSafe } from "src/ts/parser/htmlSanitize";
    import Tooltip from "../UI/components/Tooltip.svelte";

    interface Props {
        unrecommended?: boolean;
        key: (keyof (typeof language.help));
        name?: string;
    }

    let { unrecommended = false, key, name = '' }: Props = $props();
</script>

<Tooltip clickToOpen className={helpTooltipClass}>
    {#snippet trigger(props)}
        <button
            {...props}
            data-risu-help
            type="button"
            aria-label={`${name} ${language.showHelp}`.trim()}
            class="relative help ml-1 inline-flex size-4 shrink-0 items-center justify-center cursor-help risu-interactive-accent"
            style="vertical-align: -2px;"
        >
            {#if unrecommended}
                <span class="text-danger risu-interactive-accent">
                    <TriangleAlertIcon size={12} />
                </span>
            {:else}
                <CircleQuestionMarkIcon size={12} />
            {/if}
        </button>
    {/snippet}
    <div class="risu-rich-text">{@html parseMarkdownSafe(language.help[key])}</div>
</Tooltip>
