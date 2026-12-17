<script lang="ts">
  import SettingPage from '../../UI/components/SettingPage.svelte'
  import SettingTabs from '../../UI/components/SettingTabs.svelte'
  import PresetHeader from '../../UI/components/PresetHeader.svelte'
  import SettingSections from '../SettingSections.svelte'
  import PromptSettings from './PromptSettings.svelte'
  import PromptRegexBlock from './PromptPreset/PromptRegexBlock.svelte'
  import { language } from 'src/lang'
  import { settingsPages, settingTabs } from 'src/ts/setting/settingsMap'
  import { activePromptPreset } from 'src/ts/setting/promptPresetSettingsData.svelte'
  import { DBState, overlayState, settingsMenu } from 'src/ts/stores.svelte'
  import { notifyError } from 'src/ts/alert.svelte'
  import { selectSingleImageFile } from 'src/ts/util'
  import Button from '../../UI/components/Button.svelte'
  import { ImageIcon, XIcon } from '@lucide/svelte'
  const activePreset = $derived(activePromptPreset(DBState.db))

  async function uploadIcon() {
    const targetPresetId = DBState.db.activePromptPresetId
    if (!targetPresetId) return
    const selected = await selectSingleImageFile()
    if (!selected) return
    const url = URL.createObjectURL(new Blob([selected.data as BlobPart]))
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      const targetPreset = DBState.db.botPresets.find(preset => preset.id === targetPresetId)
      if (!targetPreset) return
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 48
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Unable to get 2D context')
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      targetPreset.image = canvas.toDataURL('image/jpeg', 0.7)
    } catch (error) {
      notifyError(error, { description: selected.name, source: 'uploadIcon' })
    } finally {
      URL.revokeObjectURL(url)
    }
  }
</script>

<SettingPage title={language.promptPresetMenu}>
  <PresetHeader
    label={language.currentPromptPreset}
    activeName={activePreset?.name ?? '—'}
    onManage={() => (overlayState.presetListOpen = true)}
  />
  <SettingTabs tabs={settingTabs(settingsPages.promptPreset)} bind:selected={settingsMenu.promptPreset} />

  {#if settingsMenu.promptPreset === 0}
    <SettingSections tab={settingsPages.promptPreset.tabs[0]}>
      {#snippet control()}
        <div class="flex items-center gap-2">
          {#if activePreset?.image}
            <img
              src={activePreset.image}
              alt=""
              class="h-8 w-8 rounded object-cover border border-darkborderc"
              decoding="async"
            />
          {/if}
          <Button variant="outline" size="sm" onclick={uploadIcon} data-file-picker>
            <ImageIcon />
            {activePreset?.image ? language.edit : language.select}
          </Button>
          {#if activePreset?.image}
            <Button
              variant="destructive"
              size="icon-sm"
              onclick={() => (activePreset.image = undefined)}
              aria-label={language.iconRemove}
            >
              <XIcon />
            </Button>
          {/if}
        </div>
      {/snippet}
    </SettingSections>
  {:else if settingsMenu.promptPreset === 1}
    <PromptSettings />
  {:else if settingsMenu.promptPreset === 2}
    <SettingSections tab={settingsPages.promptPreset.tabs[2]} />
  {:else if settingsMenu.promptPreset === 3}
    <PromptRegexBlock />
  {/if}
</SettingPage>
