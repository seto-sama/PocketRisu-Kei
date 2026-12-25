<script lang="ts" module>
  import type { Component } from 'svelte'
  import {
    ArrowLeftRightIcon,
    BookmarkIcon,
    CopyIcon,
    ImagePlusIcon,
    LanguagesIcon,
    MessageSquareOffIcon,
    ScissorsIcon,
    SplitIcon,
    SquarePenIcon,
    TrashIcon,
    Volume2Icon,
  } from '@lucide/svelte'
  import { language } from 'src/lang'
  import type { MessageActionId } from 'src/ts/messageMenuOrder'

  export const messageActionDisplay: Record<MessageActionId, { icon: Component; label: () => string }> = {
    translate: { icon: LanguagesIcon, label: () => language.translate },
    edit: { icon: SquarePenIcon, label: () => language.edit },
    copy: { icon: CopyIcon, label: () => language.copy },
    tts: { icon: Volume2Icon, label: () => 'TTS' },
    remove: { icon: TrashIcon, label: () => language.delete },
    addImage: { icon: ImagePlusIcon, label: () => language.addInlayImageToAssets },
    role: { icon: ArrowLeftRightIcon, label: () => language.changeMessageRole },
    bookmark: { icon: BookmarkIcon, label: () => language.bookmark.singular },
    branch: { icon: SplitIcon, label: () => language.branch },
    disable: { icon: MessageSquareOffIcon, label: () => language.disableMessage },
    disableAbove: { icon: ScissorsIcon, label: () => language.disableAbove },
  }
</script>

<script lang="ts">
  import { contextAction } from 'src/ts/gui/longtouch'
  import IconButton, { type IconButtonActiveColor, type IconButtonTone } from '../UI/components/IconButton.svelte'
  import { Item as DropdownMenuItem } from '../UI/components/dropdown-menu'
  import DropdownMenuHelp from '../UI/components/DropdownMenuHelp.svelte'
  import { closePopupMenu } from '../UI/PopupMenuHost.svelte'

  interface Props {
    id: MessageActionId
    menu: boolean
    icon?: Component
    label?: string
    help?: string
    tone?: IconButtonTone
    active?: boolean
    activeColor?: IconButtonActiveColor
    disabled?: boolean
    onclick: () => unknown
    oncontext?: (event: MouseEvent) => unknown
  }
  let {
    id,
    menu,
    icon: Icon = messageActionDisplay[id].icon,
    label = messageActionDisplay[id].label(),
    help,
    tone = 'default',
    active = false,
    activeColor = 'primary',
    disabled = false,
    onclick,
    oncontext,
  }: Props = $props()

  const openContext = $derived(
    oncontext &&
      contextAction(event => {
        void oncontext(event)
        if (menu && event.defaultPrevented) closePopupMenu()
      }),
  )
</script>

{#if menu}
  <DropdownMenuItem
    variant={tone === 'destructive' ? 'destructive' : 'default'}
    class="button-icon-{id} {active ? (activeColor === 'scoped' ? 'text-scoped' : 'text-primary') : ''}"
    {disabled}
    onSelect={() => onclick()}
    {@attach openContext}
  >
    <Icon />
    <span>{label}</span>
    {#if help}<DropdownMenuHelp text={help} />{/if}
  </DropdownMenuItem>
{:else}
  <IconButton
    size="lg"
    {tone}
    {active}
    {activeColor}
    className="button-icon-{id}"
    {disabled}
    aria-label={label}
    onclick={() => onclick()}
    icon={Icon}
    {@attach openContext}
  />
{/if}
