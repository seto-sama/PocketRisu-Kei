<script module lang="ts">
  export const legacySchemes = $state({ visible: false })
</script>

<script lang="ts">
  import { language } from 'src/lang'
  import { DBState } from 'src/ts/stores.svelte'
  import { changeColorScheme, colorSchemeList, colorSchemes } from 'src/ts/gui/colorscheme'
  import { withPaletteUndo } from 'src/ts/gui/paletteUndo'
  import Select from '../../../UI/components/Select.svelte'
  import SelectOption from '../../../UI/components/SelectOption.svelte'
  const onSchemeInputChange = (e: Event) => {
    const name = (e.target as HTMLInputElement).value
    withPaletteUndo(() => changeColorScheme(name))
  }

  // Keep the selected legacy scheme visible even when legacy options are hidden.
  const visibleSchemes = $derived(
    colorSchemeList.filter(
      scheme => !colorSchemes[scheme].legacy || legacySchemes.visible || scheme === DBState.db.colorSchemeName,
    ),
  )
  const optionLabel = (scheme: keyof typeof colorSchemes) => {
    const base = scheme === 'default' ? language.colorSchemeDefault : colorSchemes[scheme].label
    return !colorSchemes[scheme].legacy ? base : `${base} (legacy)`
  }
</script>

<Select
  className="w-(--risu-control-width)"
  size="sm"
  value={DBState.db.colorSchemeName}
  onchange={onSchemeInputChange}
>
  {#each visibleSchemes as scheme (scheme)}
    <SelectOption value={scheme}>{optionLabel(scheme)}</SelectOption>
  {/each}
  <SelectOption value="custom">Custom</SelectOption>
</Select>
