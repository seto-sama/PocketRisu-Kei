<script lang="ts" module>
  import type { Snippet } from 'svelte'
  const menu = $state({
    open: false,
    anchor: null as HTMLElement | null,
    content: null as Snippet | null,
    editing: false,
    restoreFocus: true,
  })
  export function isPopupMenuOpenFor(anchor: HTMLElement | undefined) {
    return menu.open && menu.anchor === anchor
  }
  // A right-click on an open menu switches it to editing; any other press closes it.
  export function togglePopupMenu(anchor: HTMLElement, content: Snippet, editing = false) {
    if (isPopupMenuOpenFor(anchor) && (menu.editing || !editing)) {
      menu.open = false
      return
    }
    Object.assign(menu, { open: true, anchor, content, editing, restoreFocus: true })
  }
  export function closePopupMenu() {
    menu.open = false
  }

  // The owner unmounted: don't render its snippet during the exit animation.
  export function releasePopupMenu(anchor: HTMLElement | undefined) {
    if (anchor && menu.anchor === anchor) Object.assign(menu, { open: false, anchor: null, content: null })
  }
</script>

<script lang="ts">
  import * as DropdownMenu from './components/dropdown-menu'
</script>

<DropdownMenu.Root bind:open={menu.open}>
  <DropdownMenu.Content
    side="top"
    align="end"
    class="min-w-48"
    customAnchor={menu.anchor}
    dimmed={menu.open && menu.editing}
    onInteractOutside={event => {
      // The anchor toggles the menu itself; other targets keep their focus.
      if (menu.anchor?.contains(event.target as Node)) event.preventDefault()
      else menu.restoreFocus = false
    }}
    onCloseAutoFocus={event => {
      event.preventDefault()
      if (menu.restoreFocus) menu.anchor?.focus()
    }}
    onkeydown={event => {
      // bits-ui handles Tab only for a registered trigger.
      if (event.key !== 'Tab') return
      event.preventDefault()
      menu.open = false
    }}
  >
    {@render menu.content?.()}
  </DropdownMenu.Content>
</DropdownMenu.Root>
