<script lang="ts">
  import { alertClear, alertConfirm, alertProgress, notifyError, notifySuccess } from 'src/ts/alert.svelte'
  import { language } from 'src/lang'
  import { DBState } from 'src/ts/stores.svelte'
  import { emptyModelBinding, type ModelBindingSet } from 'src/ts/preset/types'
  import Button from 'src/lib/UI/components/Button.svelte'
  import SettingSections from '../../SettingSections.svelte'
  import { settingsPages } from 'src/ts/setting/settingsMap'
  import ModelPresetList from 'src/lib/UI/ModelPresetList.svelte'
  import { requestImmediateSave } from 'src/ts/globalApi.svelte'
  import { overwriteModelBindings } from 'src/ts/storage/chatProjections'

  function ensureDefaultBinding(): ModelBindingSet {
    DBState.db.defaultModelBinding ??= emptyModelBinding()
    const binding = DBState.db.defaultModelBinding
    binding.main ??= ''
    binding.sub ??= ''
    binding.separateAux ??= false
    binding.aux ??= { memory: '', translate: '', otherAx: '' }
    binding.aux.memory ??= ''
    binding.aux.translate ??= ''
    binding.aux.otherAx ??= ''
    return binding
  }
  const defaultBinding = ensureDefaultBinding()

  async function overwriteChatBindings(scope: 'main' | 'sub') {
    if (!(await alertConfirm(language.modelPresetOverwriteConfirm))) return
    const source = $state.snapshot(ensureDefaultBinding())
    let count = 0
    try {
      await overwriteModelBindings(DBState.db.characters, scope, source, (done, total) => {
        count = done
        alertProgress(
          `${language.modelPresetOverwriteProgress} ${done}/${total}`,
          total > 0 ? (done / total) * 100 : 100,
        )
      })
      notifySuccess(language.modelPresetOverwriteSuccess.replace('{count}', String(count)))
    } catch (error) {
      notifyError(error)
    } finally {
      if (count > 0) void requestImmediateSave()
      alertClear()
    }
  }
</script>

<SettingSections tab={settingsPages.modelPreset.tabs[2]}>
  {#snippet control(id)}
    {#if id === 'modelPreset.binding.main'}
      <ModelPresetList compact warnIfEmpty bind:value={defaultBinding.main} />
    {:else if id === 'modelPreset.binding.sub'}
      <ModelPresetList compact warnIfEmpty bind:value={defaultBinding.sub} />
    {:else if id === 'modelPreset.binding.overwrite'}
      <div class="flex items-center gap-2 flex-wrap justify-end">
        <Button variant="outline" size="sm" onclick={() => overwriteChatBindings('main')}>{language.model}</Button>
        <Button variant="outline" size="sm" onclick={() => overwriteChatBindings('sub')}>{language.submodel}</Button>
      </div>
    {:else}
      {@const aux = id.slice('modelPreset.binding.'.length) as keyof typeof defaultBinding.aux}
      <ModelPresetList compact blankable bind:value={defaultBinding.aux[aux]} />
    {/if}
  {/snippet}
</SettingSections>
