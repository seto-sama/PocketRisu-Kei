<script lang="ts">
  import { BitsConfig } from 'bits-ui'
  import App from './App.svelte'
  import Toaster from './lib/UI/components/Toaster.svelte'
  import RequestStatusToaster from './lib/UI/components/RequestStatusToaster.svelte'
  import { installOverlayHost } from './ts/gui/nativePopovers'
</script>

<BitsConfig defaultPortalTo="#risu-overlays">
  <div id="risu-overlays" popover="manual" {@attach installOverlayHost}>
    <Toaster />
    <RequestStatusToaster />
  </div>
  <App />
</BitsConfig>

<style>
  #risu-overlays:popover-open {
    position: fixed;
    inset: 0 auto auto 0;
    width: 0;
    height: 0;
    overflow: visible;
    margin: 0;
    padding: 0;
    border: 0;
    color: inherit;
    background: transparent;
  }
</style>
