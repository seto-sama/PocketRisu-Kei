<script lang="ts">
    import { Tabs } from 'bits-ui'
    import type { Component } from 'svelte'
    import { cn } from 'src/lib/utils'
    import IconButton from './IconButton.svelte'
    import IconButtonGroup from './IconButtonGroup.svelte'

    interface IconTab {
        value: string
        icon: Component
        label?: string
        className?: string
    }

    interface Props {
        value: string
        tabs: IconTab[]
        onValueChange: (value: string) => void
        className?: string
    }

    let { value, tabs, onValueChange, className = '' }: Props = $props()
    // bits-ui leaves every tab out of Tab order when the value matches none of them.
    const activeValue = $derived(tabs.some(tab => tab.value === value) ? value : '')
</script>

<Tabs.Root value={activeValue} {onValueChange} activationMode="manual">
    <Tabs.List>
        {#snippet child({ props })}
            <IconButtonGroup
                {...props}
                size="xl"
                className={cn('relative bottom-2 mb-2 h-8 min-h-8 w-full items-start', className)}
            >
                {#each tabs as tab (tab.value)}
                    <Tabs.Trigger value={tab.value}>
                        {#snippet child({ props })}
                            <IconButton
                                {...props}
                                active={activeValue === tab.value}
                                title={tab.label}
                                className={tab.className}
                                icon={tab.icon}
                            />
                        {/snippet}
                    </Tabs.Trigger>
                {/each}
            </IconButtonGroup>
        {/snippet}
    </Tabs.List>
</Tabs.Root>
