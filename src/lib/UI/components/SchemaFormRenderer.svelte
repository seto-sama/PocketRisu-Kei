<script lang="ts">
    import type { Snippet } from "svelte";
    import EmptyState from "src/lib/UI/components/EmptyState.svelte";
    import type {
        ModelPreset,
        RegistryFieldSchema,
        RegistryUiField,
        RegistryUiSchema,
        RegistryWidget,
        UiVisibility,
    } from "src/ts/preset/types";
    import { localizeGroupLabel } from "src/ts/preset/registry/i18n";
    import { language } from "src/lang";
    import SchemaFieldRenderer from "./SchemaFieldRenderer.svelte";
    import SettingLayout from "src/lib/Setting/Wrappers/SettingLayout.svelte";
    import { cn } from "src/lib/utils";

    interface Props {
        schema: RegistryFieldSchema[];
        uiSchema: RegistryUiSchema;
        userValues: Record<string, unknown>;
        visibility: UiVisibility;
        preset?: ModelPreset;
        showGroupLabels?: boolean;
        first?: boolean;
        // Editor-owned row placed at the top of a profile group, e.g. max context above max output.
        leading?: { groupId: string; content: Snippet };
    }

    let {
        schema,
        uiSchema,
        userValues = $bindable(),
        visibility,
        preset,
        showGroupLabels = true,
        first = true,
        leading,
    }: Props = $props();

    type RenderEntry = {
        schemaField: RegistryFieldSchema;
        uiField: RegistryUiField;
    };

    function fieldToWidget(f: RegistryFieldSchema): RegistryWidget {
        if (f.secret) return 'secret';
        if (f.enum && f.enum.length > 0) return 'select';
        switch (f.type) {
            case 'number':
            case 'integer': return 'number-input';
            case 'boolean': return 'toggle';
            case 'json': return 'json';
            case 'stringArray': return 'string-array';
            case 'keyValue': return 'key-value';
            default: return 'text';
        }
    }

    function visibleEntries(): RenderEntry[] {
        const out: RenderEntry[] = [];
        for (const uiField of uiSchema.fields) {
            if (uiField.visibility !== visibility) continue;
            if (!evalShowIf(uiField)) continue;
            const schemaField = schema.find((f) => f.key === uiField.key);
            if (!schemaField) continue;
            out.push({ schemaField, uiField });
        }
        // Keep fields editable when an old snapshot has no UI schema.
        if (visibility === 'basic' && uiSchema.fields.length === 0) {
            for (const f of schema) {
                out.push({
                    schemaField: f,
                    uiField: { key: f.key, widget: fieldToWidget(f), visibility: 'basic' },
                });
            }
        }
        return out;
    }

    function evalShowIf(uiField: RegistryUiField): boolean {
        const cond = uiField.showIf;
        if (!cond) return true;
        const schemaDefault = schema.find((field) => field.key === cond.key)?.default;
        const v = userValues[cond.key] ?? schemaDefault;
        if (cond.equals !== undefined) return v === cond.equals;
        if (cond.notEquals !== undefined) return v !== cond.notEquals;
        return true;
    }

    const entries = $derived(visibleEntries());

    const groupedRendered = $derived.by(() => {
        const groupOrder = [...uiSchema.groups]
            .sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
        const groupIds = new Set(groupOrder.map(group => group.id));

        const buckets = new Map<string, RenderEntry[]>();
        for (const entry of entries) {
            // Old snapshots may reference a group they never defined; show those fields ungrouped.
            const key = entry.uiField.group && groupIds.has(entry.uiField.group) ? entry.uiField.group : '';
            const arr = buckets.get(key) ?? [];
            arr.push(entry);
            buckets.set(key, arr);
        }
        for (const arr of buckets.values()) {
            arr.sort((a, b) => (a.uiField.order ?? 999) - (b.uiField.order ?? 999));
        }

        const out: { id: string; label: string | null; items: RenderEntry[] }[] = [];
        if (leading && !groupIds.has(leading.groupId)) {
            out.push({ id: leading.groupId, label: null, items: [] });
        }
        for (const group of groupOrder) {
            const items = buckets.get(group.id) ?? [];
            if (items.length > 0 || group.id === leading?.groupId) {
                out.push({ id: group.id, label: localizeGroupLabel(group), items });
            }
        }
        const ungrouped = buckets.get('');
        if (ungrouped && ungrouped.length > 0) {
            out.push({ id: '', label: null, items: ungrouped });
        }
        return out;
    });

    function segmentEntries(items: RenderEntry[]): Array<{ row: boolean; items: RenderEntry[] }> {
        const segments: Array<{ row: boolean; items: RenderEntry[] }> = [];
        for (const item of items) {
            // Setting rows own their spacing and divider; don't add a form gap.
            const row = item.uiField.layout === 'row'
                || item.uiField.widget === 'toggle'
                || item.schemaField.mapsTo?.target === 'auth';
            const last = segments.at(-1);
            if (last?.row === row) {
                last.items.push(item);
            } else {
                segments.push({ row, items: [item] });
            }
        }
        return segments;
    }
</script>

{#if groupedRendered.length === 0}
    {#if visibility === 'basic' && schema.length === 0}
        <EmptyState title={language.modelPresetSnapshotEmpty} description="" layout="section" density="compact" />
    {/if}
{:else}
    <div class="flex flex-col" class:gap-6={!showGroupLabels}>
        {#each groupedRendered as group, index}
            <SettingLayout
                variant="section"
                title={showGroupLabels ? group.label ?? undefined : undefined}
                first={first && index === 0}
                embedded={!showGroupLabels}
            >
                {const hasLeading = $derived(leading?.groupId === group.id)}
                {#if hasLeading}
                    <div class="[&>*:first-child]:border-t-0">{@render leading?.content()}</div>
                {/if}
                {#each segmentEntries(group.items) as segment, segmentIndex}
                    <div class={cn(
                        !segment.row && "flex flex-col gap-3",
                        !(hasLeading && segmentIndex === 0) && "[&>*:first-child]:border-t-0",
                    )}>
                        {#each segment.items as { schemaField, uiField } (uiField.key)}
                            <SchemaFieldRenderer {schemaField} {uiField} {userValues} {preset} />
                        {/each}
                    </div>
                {/each}
            </SettingLayout>
        {/each}
    </div>
{/if}
