<script lang="ts">
    import { MenuIcon } from "@lucide/svelte";
    import { onDestroy, type Snippet } from "svelte";
    import { language } from "src/lang";
    import IconButton from "./components/IconButton.svelte";
    import { isPopupMenuOpenFor, releasePopupMenu, togglePopupMenu } from "./PopupMenuHost.svelte";

    let { children }: { children: Snippet } = $props();

    let anchor = $state<HTMLElement>();
    const open = $derived(isPopupMenuOpenFor(anchor));

    function toggle(event: MouseEvent & { currentTarget: HTMLElement }) {
        anchor = event.currentTarget;
        togglePopupMenu(anchor, children);
    }

    onDestroy(() => releasePopupMenu(anchor));
</script>

<IconButton
    size="lg"
    className="button-icon-menu"
    aria-label={language.menu}
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={toggle}
>
    <MenuIcon />
</IconButton>
