<script lang="ts">
  import { DBState } from 'src/ts/stores.svelte'
  import { updateTextThemeAndCSS } from 'src/ts/gui/colorscheme'
  import { effectiveTextThemeColors, type TextThemeColors } from 'src/ts/gui/textTheme'
  import { beginPaletteEdit, commitPaletteEdit } from 'src/ts/gui/paletteUndo'
  import ColorInput from '../../../UI/components/ColorInput.svelte'
  let { color }: { color: keyof TextThemeColors } = $props()
  const colors = $derived(
    effectiveTextThemeColors(DBState.db.textTheme, DBState.db.colorScheme.type, DBState.db.customTextTheme),
  )

  // Editing a built-in text theme forks it into custom, starting from the colors shown.
  function setColor(value: string) {
    beginPaletteEdit()
    if (DBState.db.textTheme !== 'custom') {
      DBState.db.customTextTheme = { ...colors }
      DBState.db.textTheme = 'custom'
    }
    DBState.db.customTextTheme[color] = value
    updateTextThemeAndCSS()
  }
</script>

<ColorInput bind:value={() => colors[color], setColor} onchange={commitPaletteEdit} />
