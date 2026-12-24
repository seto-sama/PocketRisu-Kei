<script module lang="ts">
  type Option = 'subscribed' | 'showCharacter'
  let pending = $state<{ option: Option; checked: boolean } | null>(null)
</script>

<script lang="ts">
  import { language } from 'src/lang'
  import { notifyError } from 'src/ts/alert.svelte'
  import {
    disableNotifications,
    enableNotifications,
    notificationState,
    setNotificationCharacter,
  } from 'src/ts/pushNotifications.svelte'
  import Switch from '../../../UI/components/Switch.svelte'

  let { option }: { option: Option } = $props()

  async function onCheckedChange(checked: boolean) {
    pending = { option, checked }
    try {
      if (option === 'showCharacter') await setNotificationCharacter(checked)
      else if (checked) await enableNotifications()
      else await disableNotifications()
    } catch (error) {
      notifyError(error instanceof Error ? error.message : String(error))
    } finally {
      pending = null
    }
  }
</script>

{#if option === 'subscribed' && pending?.option === option && pending.checked}
  <span role="status" class="mr-3 text-xs text-subtext">{language.notificationRegistering}</span>
{/if}
<Switch
  bind:checked={() => (pending?.option === option ? pending.checked : notificationState[option]), onCheckedChange}
  disabled={pending !== null}
  ariaLabel={option === 'subscribed' ? language.browserNotification : language.notificationShowCharacter}
/>
