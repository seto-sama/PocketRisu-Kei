<script lang="ts">
    import { DropdownMenu } from 'bits-ui';
    import { provideOverlayLayer } from 'src/ts/gui/overlayLayer.svelte';

    let { open = $bindable(false), ...restProps }: DropdownMenu.RootProps = $props();

    provideOverlayLayer(() => open);
</script>

<DropdownMenu.Root bind:open {...restProps} />
