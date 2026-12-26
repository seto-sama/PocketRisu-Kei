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

  // A saved name may no longer be built in; its colors still apply, so show it as custom.
  const selected = $derived(DBState.db.colorSchemeName in colorSchemes ? DBState.db.colorSchemeName : 'custom')
</script>

<Select className="w-(--risu-control-width)" size="sm" value={selected} onchange={onSchemeInputChange}>
  {#each colorSchemeList as scheme (scheme)}
    <SelectOption value={scheme}>
      {scheme === 'default' ? language.colorSchemeDefault : colorSchemes[scheme].label}
    </SelectOption>
  {/each}
  <SelectOption value="custom">Custom</SelectOption>
</Select>
