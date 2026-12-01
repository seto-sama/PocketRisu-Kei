<script lang="ts">
    import type { Snippet } from 'svelte';
    import type { SettingItem } from 'src/ts/setting/types';
    import { getLabel } from 'src/ts/setting/utils';
    import { language } from 'src/lang';
    import SettingRow from './SettingRow.svelte';

    interface Props {
        item: SettingItem;
        compact?: boolean;
        control?: Snippet;
    }

    let { item, compact = false, control }: Props = $props();

    const helpText = $derived(
        item.helpKey ? (language.help as any)[item.helpKey] : item.description
    );
</script>

<SettingRow
    title={getLabel(item)}
    description={helpText}
    helpKey={item.helpKey as keyof typeof language.help | undefined}
    {compact}
    settingId={item.id}
    {control}
/>
