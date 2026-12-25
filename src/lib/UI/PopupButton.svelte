<script lang="ts">
  import { MenuIcon } from '@lucide/svelte'
  import { onDestroy, type Snippet } from 'svelte'
  import type { Attachment } from 'svelte/attachments'
  import { language } from 'src/lang'
  import { contextAction } from 'src/ts/gui/longtouch'
  import IconButton from './components/IconButton.svelte'
  import { isPopupMenuOpenFor, releasePopupMenu, togglePopupMenu } from './PopupMenuHost.svelte'
  let { children, editor }: { children: Snippet; editor?: Snippet } = $props()
  let anchor = $state<HTMLElement>()
  const open = $derived(isPopupMenuOpenFor(anchor))

  function toggle(event: MouseEvent & { currentTarget: HTMLElement }) {
    anchor = event.currentTarget
    togglePopupMenu(anchor, children)
  }

  const editOnContext: Attachment<HTMLElement> = node =>
    contextAction(event => {
      event.preventDefault()
      anchor = node
      togglePopupMenu(node, editor, true)
    })(node)
  onDestroy(() => releasePopupMenu(anchor))
</script>

<IconButton
  size="lg"
  className={open ? 'button-icon-menu pointer-events-auto' : 'button-icon-menu'}
  aria-label={language.menu}
  aria-haspopup="menu"
  aria-expanded={open}
  onclick={toggle}
  icon={MenuIcon}
  {@attach editor && editOnContext}
/>
