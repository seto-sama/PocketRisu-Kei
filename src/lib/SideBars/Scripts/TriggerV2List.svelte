<script lang="ts">
    import { jsonArrayBlob } from 'src/ts/jsonExport'
    import { SvelteSet } from 'svelte/reactivity'
    import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
    import { PlusIcon, DownloadIcon, UploadIcon, TrashIcon, XIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import { downloadFile } from 'src/ts/download'
    import SelectOption from '../../UI/components/SelectOption.svelte'
    import Select from '../../UI/components/Select.svelte'
    import Input from '../../UI/components/Input.svelte'
    import {
        type triggerEffectV2,
        type triggerEffect,
        type triggerscript,
        displayAllowList,
        requestAllowList,
    } from 'src/ts/process/triggers'
    import { onDestroy } from 'svelte'
    import IconButton from '../../UI/components/IconButton.svelte'
    import IconButtonGroup from '../../UI/components/IconButtonGroup.svelte'
    import ActionBar from '../../UI/components/ActionBar.svelte'
    import RemoveAllButton from '../../UI/components/RemoveAllButton.svelte'
    import DisclosureList from '../../UI/components/DisclosureList.svelte'
    import Sortable, { type Options, type SortableEvent } from 'sortablejs'
    import { selectFileByDom, sleep, sortableOptions } from 'src/ts/util'
    import { getAnimationDuration } from 'src/ts/gui/animation'
    import { removeWithUndo } from 'src/ts/listUndo'
    import { escapeHtml } from 'src/ts/util/html'
    import TriggerV2EffectData from './TriggerV2EffectData.svelte'
    import SortableList from '../../UI/components/SortableList.svelte'
    import { createTriggerV2Effect, effectCategories } from './triggerV2EffectRegistry'
    import { createV2HeaderTrigger } from './triggerScriptMode'
    import {
        appendTriggerV2Effect,
        ensureTriggerV2ElseBlocks,
        getTriggerV2TopLevelDividerIndexes,
        moveTriggerV2Effect,
        removeTriggerV2Effect,
    } from './triggerV2EffectTree'

    interface Props {
        value?: triggerscript[]
        lowLevelAble?: boolean
    }

    let { value = $bindable([]), lowLevelAble = false }: Props = $props()
    let selectedIndex = $state(0)
    let selectedCategory = $state('Control')
    let triggerListElement = $state<HTMLDivElement | null>(null)
    let triggerListSortable: Sortable | null = null
    let triggerListKey = $state(0)
    const openedTriggers = new SvelteSet<triggerscript>()
    const openedEffects = new SvelteSet<triggerEffect>()
    let addingEffectForIndex = $state(-1)
    let selectedEffectType = $state('')
    let triggerNames = $derived(value.slice(1).map(candidate => candidate.comment))
    const normalizedElseTriggers = new WeakSet<triggerscript>()
    const triggerEffectSortableOptions: Partial<Options> = {
        filter: '.no-sort, .trigger-v2-drag-disabled [data-disclosure-toggle]',
        onMove: event => {
            if (event.related.hasAttribute('data-trigger-v2-drop-slot')) return -1
            if (event.related.hasAttribute('data-trigger-v2-before-else')) return -1
            if (event.related.hasAttribute('data-trigger-v2-else')) return 1
            return true
        },
    }

    $effect(() => {
        if (!value || value.length === 0) value = [createV2HeaderTrigger()]
        if (selectedIndex >= value.length) selectedIndex = Math.max(0, value.length - 1)
        if (selectedIndex < 0) selectedIndex = 0

        let normalized = false
        for (const trigger of value) {
            if (normalizedElseTriggers.has(trigger)) continue
            normalizedElseTriggers.add(trigger)
            const effect = ensureTriggerV2ElseBlocks(trigger.effect)
            if (effect === trigger.effect) continue
            trigger.effect = effect
            normalized = true
        }
        if (normalized) value = [...value]
    })

    const getFilteredTriggers = () => {
        const categoryTriggers = effectCategories[selectedCategory] || []
        return categoryTriggers.filter(effect => checkSupported(effect, selectedIndex))
    }

    const getAvailableCategories = () => {
        return Object.keys(effectCategories).filter(category => {
            const categoryTriggers = effectCategories[category] || []
            return categoryTriggers.some(effect => checkSupported(effect, selectedIndex))
        })
    }

    $effect(() => {
        const availableCategories = getAvailableCategories()
        if (availableCategories.length > 0 && !availableCategories.includes(selectedCategory)) {
            selectedCategory = availableCategories[0]
        }
    })

    const toggleTrigger = (index: number) => {
        const trigger = value?.[index]
        if (!trigger || index === 0) return
        if (openedTriggers.has(trigger)) {
            openedTriggers.delete(trigger)
            if (addingEffectForIndex === index) addingEffectForIndex = -1
        } else {
            openedTriggers.add(trigger)
            selectedIndex = index
        }
    }

    const addTrigger = () => {
        value = [
            ...value,
            {
                comment: '',
                type: 'manual',
                conditions: [],
                effect: [],
            },
        ]
        const trigger = value.at(-1)
        if (trigger) {
            openedTriggers.add(trigger)
            selectedIndex = value.length - 1
        }
    }

    const removeTriggerAt = (index: number) => {
        const trigger = value?.[index]
        if (!trigger || index === 0) return
        void removeWithUndo(
            [value],
            () => {
                openedTriggers.delete(trigger)
                for (const effect of trigger.effect) openedEffects.delete(effect)
                value = value.filter((_, triggerIndex) => triggerIndex !== index)
                addingEffectForIndex = -1
                if (selectedIndex === index) selectedIndex = 0
            },
            language.triggerDeleted,
            language.deleteConfirm(trigger.comment || 'Unnamed Trigger'),
        )
    }

    const getTriggerTypeLabel = (type: triggerscript['type']) => {
        switch (type) {
            case 'start':
                return language.triggerStart
            case 'output':
                return language.triggerOutput
            case 'input':
                return language.triggerInput
            case 'manual':
                return language.triggerManual
            case 'display':
                return language.editDisplay
            case 'request':
                return language.editProcess
            default:
                return type
        }
    }

    const renameTrigger = (index: number, comment: string) => {
        const trigger = value[index]
        if (!trigger) return
        const previousComment = trigger.comment
        for (const candidate of value.slice(1)) {
            for (const effect of candidate.effect) {
                if (effect.type === 'v2RunTrigger' && effect.target === previousComment) effect.target = comment
            }
        }
        trigger.comment = comment
    }

    const destroyTriggerListSortable = () => {
        try {
            triggerListSortable?.destroy()
        } catch {}
        triggerListSortable = null
    }

    const createTriggerListSortable = () => {
        if (!triggerListElement || triggerListSortable || openedTriggers.size > 0) return
        triggerListSortable = Sortable.create(triggerListElement, {
            onEnd: async () => {
                const indexes = Array.from(triggerListElement?.querySelectorAll('[data-trigger-v2-index]') ?? []).map(
                    element => Number(element.getAttribute('data-trigger-v2-index')),
                )
                value = [value[0], ...indexes.map(index => value[index]).filter(Boolean)]
                destroyTriggerListSortable()
                triggerListKey += 1
                await sleep(1)
                createTriggerListSortable()
            },
            ...sortableOptions,
            handle: '[data-disclosure-toggle]',
            animation: getAnimationDuration(150),
            chosenClass: 'risu-chosen-item',
            dragClass: 'risu-drag-item',
            ghostClass: 'risu-ghost-item',
        })
    }

    const toggleEffect = (triggerIndex: number, effect: triggerEffect) => {
        selectedIndex = triggerIndex
        if (openedEffects.has(effect)) {
            openedEffects.delete(effect)
        } else {
            const defaultEffect = createTriggerV2Effect(effect.type)
            if (defaultEffect) {
                for (const [field, defaultValue] of Object.entries(defaultEffect)) {
                    if (!(field in effect)) effect[field] = structuredClone(defaultValue)
                }
            }
            openedEffects.add(effect)
        }
    }

    const removeEffectAt = (triggerIndex: number, effectIndex: number) => {
        const effect = value[triggerIndex]?.effect[effectIndex]
        if (!effect) return
        void removeWithUndo(
            [value],
            () => {
                value[triggerIndex].effect = removeTriggerV2Effect(value[triggerIndex].effect, effectIndex)
                openedEffects.delete(effect)
                value = [...value]
                pruneOpenedEffects()
            },
            language.triggerEffectDeleted,
            language.deleteConfirm(language.triggerDesc[effect.type] || effect.type),
        )
    }

    const pruneOpenedEffects = () => {
        const liveEffects = new Set(value.flatMap(trigger => trigger.effect))
        for (const effect of openedEffects) {
            if (!liveEffects.has(effect)) openedEffects.delete(effect)
        }
    }

    const reorderEffect = (triggerIndex: number, event: SortableEvent) => {
        const fromIndex = Number(event.item.dataset.triggerV2EffectIndex)
        if (!Number.isInteger(fromIndex)) return

        let nextEffectElement = event.item.nextElementSibling as HTMLElement | null
        while (nextEffectElement && !nextEffectElement.hasAttribute('data-trigger-v2-effect-index')) {
            nextEffectElement = nextEffectElement.nextElementSibling as HTMLElement | null
        }
        const insertIndex = nextEffectElement
            ? Number(nextEffectElement.dataset.triggerV2EffectIndex)
            : value[triggerIndex].effect.length
        if (!Number.isInteger(insertIndex)) return

        selectedIndex = triggerIndex
        value[triggerIndex].effect = moveTriggerV2Effect(value[triggerIndex].effect, fromIndex, insertIndex)
        value = [...value]
        pruneOpenedEffects()
    }

    const addEffect = (triggerIndex: number, type: string) => {
        const trigger = value[triggerIndex]
        if (!trigger) return
        selectedIndex = triggerIndex
        const newEffect = createTriggerV2Effect(type)
        if (!newEffect) return
        const lastEffect = trigger.effect.at(-1) as triggerEffectV2 | undefined
        newEffect.indent =
            lastEffect?.type === 'v2EndIndent' ? Math.max(0, lastEffect.indent - 1) : (lastEffect?.indent ?? 0)
        trigger.effect = appendTriggerV2Effect(trigger.effect, newEffect)
        openedEffects.add(newEffect)
        addingEffectForIndex = -1
        value = [...value]
    }

    $effect(() => {
        if (openedTriggers.size > 0 && triggerListSortable) {
            destroyTriggerListSortable()
        } else if (openedTriggers.size === 0 && triggerListElement && !triggerListSortable) {
            createTriggerListSortable()
        }
    })

    const importTriggers = async () => {
        const [file] = await selectFileByDom(['json'])
        if (!file) return

        try {
            const text = await file.text()
            const importedTriggers = JSON.parse(text)

            if (!Array.isArray(importedTriggers)) {
                return
            }

            for (const trigger of importedTriggers) {
                if (
                    !Object.hasOwn(trigger, 'comment') ||
                    !Object.hasOwn(trigger, 'type') ||
                    !Object.hasOwn(trigger, 'conditions') ||
                    !Object.hasOwn(trigger, 'effect') ||
                    !Array.isArray(trigger.conditions) ||
                    !Array.isArray(trigger.effect)
                ) {
                    return
                }
            }

            for (const trigger of importedTriggers) {
                value.push(trigger)
            }
        } catch (error) {
            console.error('Import error:', error)
        }
    }

    const checkSupported = (e: string, triggerIndex: number) => {
        if (!value || value.length === 0 || triggerIndex < 0 || triggerIndex >= value.length || !value[triggerIndex]) {
            return false
        }
        if (value[triggerIndex].type === 'display') {
            return displayAllowList.includes(e)
        }
        if (value[triggerIndex].type === 'request') {
            return requestAllowList.includes(e)
        }
        if (effectCategories['Special'].includes(e)) {
            return false
        }

        if (lowLevelAble) {
            return true
        }
        return !effectCategories['Low Level'].includes(e)
    }

    // Effect values come from imported cards and modules, and the summary is rendered as HTML.
    const escapeDisplayValue = (value: unknown) => {
        if (value === undefined || value === null || typeof value === 'number' || typeof value === 'boolean') {
            return value
        }
        return escapeHtml(String(value))
    }

    const effectIndent = (effect: triggerEffect) => Number((effect as triggerEffectV2).indent) || 0

    const formatEffectDisplay = (effect: triggerEffect, triggerIndex = selectedIndex) => {
        const type = effect.type
        const indent = effectIndent(effect)

        if (!checkSupported(type, triggerIndex)) {
            return `<span class="text-danger">${language.triggerDesc.v2UnsupportedTriggerDesc}</span>`
        }

        const txt = ((language.triggerDesc[type + 'Desc'] as string) || escapeHtml(String(type))).replace(
            /{{(.+?)}}/g,
            (match, p1) => {
                const d = escapeDisplayValue(effect[p1])

                if (type === 'v2Comment' && p1 === 'value') {
                    return `<span class="text-syntax-comment">${d || ''}</span>`
                }

                if (typeof d === 'boolean') {
                    return `<span class="text-syntax-literal">${d ? 'true' : 'false'}</span>`
                }

                if (p1.endsWith('Type')) {
                    return `<span class="text-syntax-type">${d || 'null'}</span>`
                }
                if (p1 === 'condition' || p1 === 'operator') {
                    return `<span class="text-syntax-keyword">${d || 'null'}</span>`
                }
                if (effect[p1 + 'Type'] === 'var') {
                    return `<span class="text-syntax-variable">${d || 'null'}</span>`
                }
                if (effect[p1 + 'Type'] === 'value') {
                    return `<span class="text-syntax-literal">"${d}"</span>`
                }
                if (effect.type === 'v2SetVar' && p1 === 'var') {
                    return `<span class="text-syntax-variable">${d || 'null'}</span>`
                }
                if (effect.type === 'v2DeclareLocalVar' && p1 === 'var') {
                    return `<span class="text-syntax-variable">${d || 'null'}</span>`
                }
                return `<span class="text-syntax-type">${d || 'null'}</span>`
            },
        )

        if (type === 'v2Comment') {
            return `<div class="text-syntax-comment italic line-clamp-4" style="margin-left:${indent}rem; word-break: break-all; overflow-wrap: break-word;">// ${txt}</div>`
        }

        return `<div class="text-maintext line-clamp-4" style="margin-left:${indent}rem; word-break: break-all; overflow-wrap: break-word;">${txt}</div>`
    }

    $effect(() => {
        triggerListSortable?.option('animation', getAnimationDuration(150))
    })

    onDestroy(destroyTriggerListSortable)
</script>

<div class="relative">
    {#key triggerListKey}
        <DisclosureList className="mt-2" bind:element={triggerListElement}>
            {#if value.length <= 1}
                <EmptyState title={language.noTriggerScripts} description="" layout="inline" />
            {/if}
            {#each value as trigger, i}
                {#if i > 0}
                    {const topLevelDividerIndexes = $derived(getTriggerV2TopLevelDividerIndexes(trigger.effect))}
                    <DisclosureList
                        variant="item"
                        open={openedTriggers.has(trigger)}
                        onToggle={() => toggleTrigger(i)}
                        data-disclosure-drag-name={trigger.comment || 'Unnamed Trigger'}
                        data-trigger-v2-index={i}
                    >
                        {#snippet header()}
                            <div class="flex min-w-0 flex-1 items-center gap-2">
                                <span class="min-w-0 flex-1 truncate">{trigger.comment || 'Unnamed Trigger'}</span>
                                <span class="hidden shrink-0 text-xs text-subtext sm:inline">
                                    {getTriggerTypeLabel(trigger.type)}
                                </span>
                            </div>
                        {/snippet}
                        {#snippet actions()}
                            <IconButton
                                className="no-sort"
                                tone="destructive"
                                data-disclosure-action="delete"
                                aria-label={language.delete}
                                onclick={event => {
                                    event.stopPropagation()
                                    removeTriggerAt(i)
                                }}
                            >
                                <TrashIcon />
                            </IconButton>
                        {/snippet}

                        <div data-disclosure-field>
                            <div data-disclosure-label>{language.name}</div>
                            <div data-disclosure-control>
                                <Input
                                    value={trigger.comment}
                                    oninput={event => renameTrigger(i, event.currentTarget.value)}
                                />
                            </div>
                        </div>

                        <div data-disclosure-field>
                            <div data-disclosure-label>{language.triggerOn}</div>
                            <div data-disclosure-control>
                                <Select bind:value={trigger.type}>
                                    <SelectOption value="start">{language.triggerStart}</SelectOption>
                                    <SelectOption value="output">{language.triggerOutput}</SelectOption>
                                    <SelectOption value="input">{language.triggerInput}</SelectOption>
                                    <SelectOption value="manual">{language.triggerManual}</SelectOption>
                                    <SelectOption value="display">{language.editDisplay}</SelectOption>
                                    <SelectOption value="request">{language.editProcess}</SelectOption>
                                </Select>
                            </div>
                        </div>

                        <div class="mt-2 mb-2 flex items-center justify-between">
                            <span class="text-sm text-maintext">{language.action} {language.list}</span>
                            <IconButton
                                aria-label={language.add}
                                onclick={event => {
                                    event.stopPropagation()
                                    selectedIndex = i
                                    selectedEffectType = ''
                                    addingEffectForIndex = addingEffectForIndex === i ? -1 : i
                                }}
                            >
                                {#if addingEffectForIndex === i}<XIcon />{:else}<PlusIcon />{/if}
                            </IconButton>
                        </div>

                        {#if addingEffectForIndex === i}
                            <div class="mb-2 rounded-md border border-darkborderc bg-darkbg p-2">
                                <div class="flex min-h-10 w-full items-center justify-between gap-2 px-1">
                                    <span class="min-w-0">{language.type}</span>
                                    <Select
                                        className="flex-1 min-w-0"
                                        bind:value={selectedCategory}
                                        onchange={() => (selectedEffectType = '')}
                                    >
                                        {#each getAvailableCategories() as category (category)}
                                            <SelectOption value={category}>
                                                {language.triggerCategories[category] || category}
                                            </SelectOption>
                                        {/each}
                                    </Select>
                                </div>
                                <div class="flex min-h-10 w-full items-center justify-between gap-2 px-1">
                                    <span class="min-w-0">{language.action}</span>
                                    {#key selectedCategory}
                                        <Select
                                            className="flex-1 min-w-0"
                                            bind:value={selectedEffectType}
                                            onchange={event => {
                                                const type = event.currentTarget.value
                                                if (type) addEffect(i, type)
                                            }}
                                        >
                                            <SelectOption value="">{language.select}</SelectOption>
                                            {#each getFilteredTriggers() as type (type)}
                                                <SelectOption value={type}>{language.triggerDesc[type]}</SelectOption>
                                            {/each}
                                        </Select>
                                    {/key}
                                </div>
                            </div>
                        {/if}

                        <DisclosureList background={false} className="border-darkborderc p-2">
                            {#if trigger.effect.length === 0}
                                <EmptyState
                                    title={language.noEffect}
                                    description=""
                                    layout="inline"
                                    density="compact"
                                />
                            {/if}
                            <SortableList
                                className="w-full"
                                draggable="[data-trigger-v2-sortable-item]"
                                dataAttribute="data-sortable-key"
                                handle="[data-disclosure-toggle]"
                                options={triggerEffectSortableOptions}
                                onReorder={(_orderedKeys, event) => reorderEffect(i, event)}
                            >
                                {#each trigger.effect as effect, effectIndex (effect)}
                                    {#if effect.type === 'v2EndIndent'}
                                        <div
                                            class="no-sort -my-1 h-2"
                                            data-trigger-v2-sortable-item
                                            data-trigger-v2-drop-slot
                                            data-sortable-key={`drop-${effectIndex}`}
                                            aria-hidden="true"
                                        ></div>
                                    {/if}
                                    <div
                                        role="listitem"
                                        data-trigger-v2-sortable-item
                                        data-sortable-key={`effect-${effectIndex}`}
                                        data-trigger-v2-effect-index={effectIndex}
                                        data-trigger-v2-before-else={effect.type === 'v2EndIndent' &&
                                        trigger.effect[effectIndex + 1]?.type === 'v2Else'
                                            ? ''
                                            : undefined}
                                        data-trigger-v2-else={effect.type === 'v2Else' ? '' : undefined}
                                        class:trigger-v2-drag-disabled={openedEffects.has(effect)}
                                        class:no-sort={effect.type === 'v2EndIndent' || effect.type === 'v2Else'}
                                        class:cursor-grab={!openedEffects.has(effect) &&
                                            effect.type !== 'v2EndIndent' &&
                                            effect.type !== 'v2Else'}
                                    >
                                        <TriggerV2EffectData
                                            value={effect as triggerEffectV2}
                                            open={openedEffects.has(effect)}
                                            removable={effect.type !== 'v2EndIndent' && effect.type !== 'v2Else'}
                                            divider={topLevelDividerIndexes.has(effectIndex)}
                                            {triggerNames}
                                            titleHtml={effect.type === 'v2EndIndent'
                                                ? `<span class="text-xs text-subtext" style="margin-left:${effectIndent(effect)}rem">${language.triggerInputLabels.blockEnd}</span>`
                                                : formatEffectDisplay(effect, i)}
                                            onToggle={() => {
                                                if (effect.type !== 'v2EndIndent') toggleEffect(i, effect)
                                            }}
                                            onRemove={() => removeEffectAt(i, effectIndex)}
                                        />
                                    </div>
                                {/each}
                            </SortableList>
                        </DisclosureList>
                    </DisclosureList>
                {/if}
            {/each}
        </DisclosureList>
    {/key}

    <ActionBar mode="footer">
        <IconButtonGroup>
            <IconButton aria-label={language.add} onclick={addTrigger}>
                <PlusIcon />
            </IconButton>
            <IconButton
                aria-label={language.export}
                title={language.export}
                onclick={() => {
                    const jsonData = jsonArrayBlob(value.slice(1))
                    downloadFile(`triggers-${Date.now()}.json`, jsonData)
                }}
            >
                <DownloadIcon />
            </IconButton>
            <IconButton aria-label={language.import} title={language.import} onclick={importTriggers} data-file-picker>
                <UploadIcon />
            </IconButton>
        </IconButtonGroup>
        <RemoveAllButton
            {value}
            target={language.triggerScript}
            disabled={value.length <= 1}
            onRemove={() => {
                value = value.slice(0, 1)
                openedTriggers.clear()
                openedEffects.clear()
                selectedIndex = 0
                addingEffectForIndex = -1
            }}
        />
    </ActionBar>
</div>
