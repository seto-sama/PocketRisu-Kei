<script lang="ts">
  import { Toaster as SonnerToaster, type ToasterProps } from 'svelte-sonner'
  import { isTouchDevice } from 'src/ts/gui/breakpoints'
  import { toastLayer } from 'src/ts/gui/overlayStack'
  import { DBState } from 'src/ts/stores.svelte'
  let { ...rest }: ToasterProps = $props()
  const position = $derived<ToasterProps['position']>(isTouchDevice.current ? 'top-center' : 'top-right')
</script>

<SonnerToaster
  theme={DBState.db.colorScheme?.type ?? 'dark'}
  class="risu-toaster"
  style="z-index: {toastLayer}"
  {position}
  swipeDirections={['top', 'right']}
  richColors
  duration={3500}
  visibleToasts={8}
  pauseWhenPageIsHidden
  toastOptions={{
    classes: {
      toast: 'risu-toast',
      title: 'risu-toast-title',
      description: 'risu-toast-description',
    },
  }}
  {...rest}
/>
