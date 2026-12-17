<script lang="ts">
  import { CommandIcon, Grid2x2Icon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import { settingsPages, settingTabs } from 'src/ts/setting/settingsMap'
  import { DBState, settingsMenu } from 'src/ts/stores.svelte'
  import SettingSections from '../SettingSections.svelte'
  import SettingPage from '../../UI/components/SettingPage.svelte'
  import SettingTabs from '../../UI/components/SettingTabs.svelte'
  import Button from '../../UI/components/Button.svelte'
  import Input from '../../UI/components/Input.svelte'
  import Switch from '../../UI/components/Switch.svelte'
  import { notifyError } from 'src/ts/alert.svelte'
  import { requestMotionPermission } from 'src/ts/gui/shakeGesture'
  import { isApplePlatform } from 'src/ts/platform'

  // Lucide has no Windows logo, so the four-pane grid stands in for the Win key.
  const metaKey = isApplePlatform ? { icon: CommandIcon, label: 'Command' } : { icon: Grid2x2Icon, label: 'Win' }

  async function allowMotion() {
    if (!(await requestMotionPermission())) notifyError(language.motionPermissionDenied)
  }

  function formatHotkeyKey(key: string) {
    return key === ' ' ? 'SPACE' : (key?.toLocaleUpperCase() ?? '')
  }
</script>

<SettingPage title={language.hotkey}>
  <SettingTabs tabs={settingTabs(settingsPages.hotkey)} bind:selected={settingsMenu.hotkey} />
  <SettingSections tab={settingsPages.hotkey.tabs[settingsMenu.hotkey]} compact>
    {#snippet control(id)}
      {@const hotkey = DBState.db.hotkeys.find(({ action }) => id === `hotkey.${action}`)}
      {#if id === 'gesture.motionPermission'}
        <Button variant="outline" size="sm" onclick={allowMotion}>{language.motionPermissionAllow}</Button>
      {:else if hotkey}
        {@const label = language.hotkeyDesc[hotkey.action as keyof typeof language.hotkeyDesc]}
        {#if hotkey.disabled}
          <div class="flex h-8 items-center">
            <Switch reverse bind:checked={hotkey.disabled} ariaLabel={label} />
          </div>
        {:else}
          <div class="flex items-center gap-2">
            <Button
              variant={hotkey.meta ? 'default' : 'outline'}
              size="icon-sm"
              title={metaKey.label}
              aria-pressed={hotkey.meta ?? false}
              onclick={() => (hotkey.meta = !hotkey.meta)}
            >
              <metaKey.icon />
            </Button>
            <Button
              variant={hotkey.ctrl ? 'default' : 'outline'}
              size="sm"
              aria-pressed={hotkey.ctrl ?? false}
              onclick={() => (hotkey.ctrl = !hotkey.ctrl)}
            >
              Ctrl
            </Button>
            <Button
              variant={hotkey.shift ? 'default' : 'outline'}
              size="sm"
              aria-pressed={hotkey.shift ?? false}
              onclick={() => (hotkey.shift = !hotkey.shift)}
            >
              Shift
            </Button>
            <Button
              variant={hotkey.alt ? 'default' : 'outline'}
              size="sm"
              aria-pressed={hotkey.alt ?? false}
              onclick={() => (hotkey.alt = !hotkey.alt)}
            >
              Alt
            </Button>
            <Input
              value={formatHotkeyKey(hotkey.key)}
              readonly
              aria-label={`${label} ${language.hotkey}`}
              className="h-8 min-h-8 w-24 text-center text-sm"
              onkeydown={event => {
                event.preventDefault()
                event.stopPropagation()
                if (event.key === 'Backspace') {
                  hotkey.disabled = true
                  return
                }
                hotkey.key = event.key
                hotkey.disabled = false
              }}
            />
          </div>
        {/if}
      {/if}
    {/snippet}
  </SettingSections>
</SettingPage>
