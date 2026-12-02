<script lang="ts">
    // Extend past p-1 to span the menu width.
    import { DropdownMenu } from 'bits-ui';
    import { cn } from 'src/lib/utils';

    let {
        ref = $bindable(null),
        class: className,
        ...restProps
    }: DropdownMenu.SeparatorProps = $props();
</script>

<DropdownMenu.Separator
    bind:ref
    data-slot="dropdown-menu-separator"
    class={cn('-mx-1 my-1 h-px bg-darkborderc', className)}
    {...restProps}
/>
