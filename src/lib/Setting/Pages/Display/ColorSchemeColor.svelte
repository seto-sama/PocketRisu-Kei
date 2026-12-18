<script lang="ts">
  import { DBState } from 'src/ts/stores.svelte'
  import { updateColorScheme, type ColorScheme } from 'src/ts/gui/colorscheme'
  import { beginPaletteEdit, commitPaletteEdit } from 'src/ts/gui/paletteUndo'
  import ColorInput from '../../../UI/components/ColorInput.svelte'
  let { color }: { color: Exclude<keyof ColorScheme, 'type'> } = $props()

  // Editing a built-in palette forks it: db.colorScheme already holds its colors.
  function setColor(value: string) {
    beginPaletteEdit()
    DBState.db.colorScheme[color] = value
    DBState.db.colorSchemeName = 'custom'
    updateColorScheme()
  }
</script>

<ColorInput bind:value={() => DBState.db.colorScheme[color], setColor} onchange={commitPaletteEdit} />
