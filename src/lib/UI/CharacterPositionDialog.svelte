<script lang="ts">
    import { untrack } from 'svelte'
    import { language } from 'src/lang'
    import Dialog from './components/Dialog.svelte'
    import Button from './components/Button.svelte'
    import {
        CHARACTER_POSITION_COLUMNS,
        CHARACTER_POSITION_ROWS,
        MAX_NAI_CHARACTERS,
        parseCharacterPrompts,
        setCharacterPosition,
    } from 'src/ts/imageGeneration/characterPrompts'

    let {
        open = $bindable(false),
        prompt = $bindable(''),
        onChange,
    }: {
        open?: boolean
        prompt?: string
        onChange?: () => void
    } = $props()

    let selected = $state(0)
    let positions = $state<(string | undefined)[]>([])
    const characters = $derived(parseCharacterPrompts(prompt).characters.slice(0, MAX_NAI_CHARACTERS))
    const columns = [...CHARACTER_POSITION_COLUMNS]
    const rows = Array.from({ length: CHARACTER_POSITION_ROWS }, (_, index) => index + 1)

    $effect(() => {
        if (!open) return
        untrack(() => {
            positions = characters.map(character => character.position)
            selected = 0
        })
    })

    function save() {
        prompt = positions.reduce((text, position, index) => setCharacterPosition(text, index, position), prompt)
        onChange?.()
        open = false
    }
</script>

<Dialog bind:open size="sm">
    {#snippet title()}{language.characterPosition}{/snippet}
    <div class="flex flex-col gap-3">
        <div class="flex flex-col gap-1">
            {#each characters as character, index (index)}
                <Button
                    variant={index === selected ? 'primary' : 'outline'}
                    size="sm"
                    className="justify-start"
                    onclick={() => {
                        selected = index
                    }}
                >
                    <span class="min-w-0 truncate">
                        {language.characterPositionCharacter(index + 1)}
                        {character.prompt}
                    </span>
                    <span class="shrink-0">: {positions[index] ?? language.characterPositionUnset}</span>
                </Button>
            {/each}
        </div>
        <div class="grid grid-cols-9 gap-0.5" role="group" aria-label={language.characterPosition}>
            {#each rows as row (row)}
                {#each columns as column (column)}
                    {@const position = `${column}${row}`}
                    {@const occupants = positions.flatMap((occupied, index) =>
                        occupied === position ? [index + 1] : [],
                    )}
                    <button
                        type="button"
                        title={position}
                        aria-pressed={positions[selected] === position}
                        class={[
                            'aspect-square rounded-sm border text-[10px] leading-none',
                            positions[selected] === position
                                ? 'border-transparent bg-primary text-on-primary'
                                : occupants.length
                                  ? 'border-darkborderc bg-selected text-maintext'
                                  : 'border-darkborderc text-subtext',
                        ]}
                        onclick={() => {
                            positions[selected] = position
                        }}
                    >
                        {occupants.join(',') || (position === 'E5' ? '·' : '')}
                    </button>
                {/each}
            {/each}
        </div>
    </div>
    {#snippet footer()}
        <div class="flex w-full items-center justify-between gap-2">
            <Button
                variant="outline"
                onclick={() => {
                    positions = positions.map(() => undefined)
                }}
            >
                {language.reset}
            </Button>
            <Button variant="primary" onclick={save}>{language.save}</Button>
        </div>
    {/snippet}
</Dialog>
