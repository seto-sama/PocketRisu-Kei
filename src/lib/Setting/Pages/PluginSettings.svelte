<script lang="ts">
  import EmptyState from 'src/lib/UI/components/EmptyState.svelte'
  import {
    DownloadIcon,
    GlobeIcon,
    PlusIcon,
    TrashIcon,
    LinkIcon,
    PowerIcon,
    PowerOffIcon,
    ShieldIcon,
    SquarePenIcon,
    UploadIcon,
  } from '@lucide/svelte'
  import { language } from 'src/lang'
  import SettingPage from '../../UI/components/SettingPage.svelte'
  import { alertConfirm, notifyError, notifySuccess } from 'src/ts/alert.svelte'
  import { DBState, showPopupEditor } from 'src/ts/stores.svelte'
  import {
    checkPluginUpdate,
    getBlankPluginSource,
    importPlugin,
    isSupportedPlugin,
    loadPlugins,
    updatePlugin,
    type RisuPlugin,
  } from 'src/ts/plugins/plugins.svelte'
  import { downloadFile, sanitizeFileName } from 'src/ts/download'
  import { requestImmediateSave } from 'src/ts/storage/databaseSave.svelte'
  import { allPortsPattern, normalizeAllowedLocalUrl } from 'src/ts/network/localNetwork'
  import Button from '../../UI/components/Button.svelte'
  import Dialog from '../../UI/components/Dialog.svelte'
  import SettingsList from '../../UI/components/SettingsList.svelte'
  import { editPluginPermissions } from 'src/ts/plugins/apiV3/v3.svelte'
  import Input from '../../UI/components/Input.svelte'
  import SettingLayout from 'src/lib/Setting/Wrappers/SettingLayout.svelte'
  import NumberInput from '../../UI/components/NumberInput.svelte'
  import Select from '../../UI/components/Select.svelte'
  import SelectOption from '../../UI/components/SelectOption.svelte'
  import Checkbox from '../../UI/components/Checkbox.svelte'
  import ChoiceGroup from '../../UI/components/ChoiceGroup.svelte'
  import Textarea from '../../UI/components/Textarea.svelte'
  import IconButton from '../../UI/components/IconButton.svelte'
  import IconButtonGroup from '../../UI/components/IconButtonGroup.svelte'
  import Tooltip from '../../UI/components/Tooltip.svelte'
  import SortableList from '../../UI/components/SortableList.svelte'
  import { deletePluginWithUndo } from 'src/ts/settingsUndo'
  import { pluginDisabledForMemorySession } from 'src/ts/plugins/pluginMemorySafety.svelte'
  import { isEventFromInteractiveChild } from 'src/lib/utils'
  const showParams = $state<string[]>([])
  let pluginSearch = $state('')
  let {
    embedded = false,
  }: {
    embedded?: boolean
  } = $props()

  function pluginTitle(plugin: RisuPlugin) {
    return plugin.displayName ?? plugin.name
  }

  let localUrlsOpen = $state(false)
  let localUrlInput = $state('')
  let localUrlError = $state('')

  function updateLocalUrls(urls: string[]) {
    DBState.db.allowedLocalUrls = urls
    void requestImmediateSave()
  }

  function addLocalUrl(event: SubmitEvent) {
    event.preventDefault()
    const url = normalizeAllowedLocalUrl(localUrlInput)
    if (!url) localUrlError = language.invalidLocalUrl
    else if (DBState.db.allowedLocalUrls.includes(url)) localUrlError = language.duplicateLocalUrl
    else {
      updateLocalUrls([...DBState.db.allowedLocalUrls, url])
      localUrlInput = localUrlError = ''
    }
  }

  let permissionEditor = $state<Awaited<ReturnType<typeof editPluginPermissions>>>()
  let permissionTitle = $state('')
  let permissionOpen = $state(false)
  let savingPermissions = $state(false)
  const permissionChanges = $derived(permissionEditor?.decisions.filter(row => row.granted !== row.original))

  async function openPermissions(plugin: RisuPlugin) {
    try {
      permissionEditor = await editPluginPermissions(plugin)
      permissionTitle = pluginTitle(plugin)
      permissionOpen = true
    } catch (error) {
      notifyError(error)
    }
  }

  async function savePermissions(reset = false) {
    if (reset && !(await alertConfirm(language.resetPluginPermissionConfirm.replace('{}', permissionTitle)))) return
    savingPermissions = true
    try {
      await permissionEditor.save(reset ? undefined : permissionChanges)
      permissionOpen = false
      if (reset) notifySuccess(language.resetPluginPermissionDone.replace('{}', permissionTitle))
    } catch (error) {
      notifyError(error)
    } finally {
      savingPermissions = false
    }
  }

  function pluginDescription(plugin: RisuPlugin) {
    const version = plugin.versionOfPlugin?.replace(/^v/i, '')
    return version ? `${plugin.name} v${version}` : plugin.name
  }

  function pluginKey(plugin: RisuPlugin, index: number) {
    return plugin.name || `${index}`
  }

  function hasVisibleParams(plugin: RisuPlugin) {
    return Object.keys(plugin.arguments).some(arg => !arg.startsWith('hidden_'))
  }

  // Plugin-authored "label|value" lists; ChoiceGroup keys items by value, so drop repeats.
  function radioOptions(radio: string) {
    const seen = new Set<string>()
    return radio.split(',').flatMap(option => {
      const parts = option.split('|')
      const value = parts.at(-1) ?? ''
      if (seen.has(value)) return []
      seen.add(value)
      return [{ label: parts[0] ?? value, value }]
    })
  }

  function toggleParams(plugin: RisuPlugin, index: number) {
    const key = pluginKey(plugin, index)
    if (showParams.includes(key)) showParams.splice(showParams.indexOf(key), 1)
    else showParams.push(key)
  }

  function filteredPlugins(plugins: RisuPlugin[] = [], search: string) {
    const normalized = search.trim().toLowerCase()
    return plugins
      .map((plugin, index) => ({ plugin, index }))
      .filter(({ plugin }) => {
        if (!normalized) return true
        return pluginTitle(plugin).toLowerCase().includes(normalized) || plugin.name.toLowerCase().includes(normalized)
      })
  }
  const visiblePlugins = $derived(filteredPlugins(DBState.db.plugins, pluginSearch))

  function reorderPlugins(orderedKeys: string[]) {
    const plugins = DBState.db.plugins ?? []
    const visibleByKey = new Map(visiblePlugins.map(({ plugin, index }) => [pluginKey(plugin, index), plugin]))
    const reorderedVisible = orderedKeys
      .map(key => visibleByKey.get(key))
      .filter((plugin): plugin is RisuPlugin => !!plugin)
    if (reorderedVisible.length !== orderedKeys.length) return
    const visibleKeys = new Set(orderedKeys)
    let visibleIndex = 0
    DBState.db.plugins = plugins.map((plugin, index) =>
      visibleKeys.has(pluginKey(plugin, index)) ? (reorderedVisible[visibleIndex++] ?? plugin) : plugin,
    )
    void loadPlugins()
    void requestImmediateSave()
  }

  function openPluginScriptEditor(plugin: RisuPlugin) {
    const originalScript = plugin.script ?? ''
    showPopupEditor({
      value: originalScript,
      title: pluginTitle(plugin),
      mode: 'plain',
      commitMode: 'submit',
      onCommit: async nextScript => {
        if (nextScript === originalScript) return true
        const updated = await importPlugin(nextScript, {
          isUpdate: true,
          originalPluginName: plugin.name,
        })
        if (updated) notifySuccess(language.pluginUpdated)
        return updated
      },
    })
  }

  function openNewPluginEditor() {
    showPopupEditor({
      value: getBlankPluginSource(),
      title: language.createPlugin,
      mode: 'plain',
      commitMode: 'submit',
      onCommit: async script => {
        const created = await importPlugin(script)
        if (created) notifySuccess(language.pluginCreated)
        return created
      },
    })
  }
</script>

{#snippet content()}
  <SettingLayout variant="search" className="mb-4">
    <Input className="min-w-0 grow" placeholder={language.search} bind:value={pluginSearch} />
    {#snippet control()}
      <IconButtonGroup size="lg">
        <IconButton title={language.createPlugin} onclick={openNewPluginEditor} icon={PlusIcon} />

        <IconButton
          title={language.importPlugin}
          onclick={() => void importPlugin()}
          data-file-picker
          icon={UploadIcon}
        />
        <IconButton
          title={language.allowedLocalUrls}
          icon={GlobeIcon}
          onclick={() => {
            localUrlInput = localUrlError = ''
            localUrlsOpen = true
          }}
        />
      </IconButtonGroup>
    {/snippet}
  </SettingLayout>

  <SortableList className="w-full max-w-full flex flex-col gap-3 flex-1 overflow-y-auto" onReorder={reorderPlugins}>
    {#if pluginSearch.trim() && visiblePlugins.length === 0}
      <EmptyState layout="section" />
    {:else if !DBState.db.plugins || DBState.db.plugins?.length === 0}
      <EmptyState title={language.noPlugins} description="" layout="section" />
    {/if}
    {#each visiblePlugins as { plugin, index } (plugin.name)}
      {const pluginUnsupported = $derived(!isSupportedPlugin(plugin))}
      {const memoryPowerLocked = $derived(pluginDisabledForMemorySession(plugin))}
      {const pluginPowerLocked = $derived(memoryPowerLocked || pluginUnsupported)}
      {const pluginPoweredOn = $derived(!!plugin.enabled && !pluginPowerLocked)}
      {const pluginPowerLabel = $derived(
        pluginUnsupported
          ? language.pluginApiUnsupported
          : memoryPowerLocked
            ? language.pluginMemoryDisabledForSession
            : pluginPoweredOn
              ? language.disablePlugin
              : language.enablePlugin,
      )}
      <div
        data-sortable-key={pluginKey(plugin, index)}
        class="flex items-center text-maintext border border-darkborderc rounded-md p-3 risu-interactive-surface transition-colors text-left cursor-grab active:cursor-grabbing"
        role="button"
        tabindex="0"
        aria-expanded={plugin.version !== 1 && hasVisibleParams(plugin)
          ? showParams.includes(pluginKey(plugin, index))
          : undefined}
        onclick={() => toggleParams(plugin, index)}
        onkeydown={event => {
          if (isEventFromInteractiveChild(event) || (event.key !== 'Enter' && event.key !== ' ')) return
          event.preventDefault()
          toggleParams(plugin, index)
        }}
      >
        <div class="flex flex-col min-w-0 grow">
          <span class="text-sm text-maintext truncate flex items-center gap-1.5">
            <span class="truncate">{pluginTitle(plugin)}</span>
          </span>
          <span class="text-xs text-subtext truncate">{pluginDescription(plugin)}</span>
        </div>
        <IconButtonGroup className="no-sort shrink-0 ml-2">
          {#if plugin.customLink}
            {#each plugin.customLink as link}
              {#if typeof link.link === 'string' && (link.link.startsWith('http://') || link.link.startsWith('https://'))}
                <Tooltip size="compact">
                  {#snippet trigger(props)}
                    <a
                      {...props}
                      href={link.link}
                      target="_blank"
                      rel="nofollow noopener noreferrer"
                      class="inline-flex size-6 shrink-0 items-center justify-center text-subtext risu-interactive-accent"
                      aria-label={link.hoverText ?? link.link}
                      onclick={e => {
                        e.stopPropagation()
                      }}
                    >
                      <LinkIcon></LinkIcon>
                    </a>
                  {/snippet}
                  <span class="risu-plain-text">{link.hoverText ?? link.link}</span>
                </Tooltip>
              {/if}
            {/each}
          {/if}

          {#if plugin.updateURL}
            {#await checkPluginUpdate(plugin) then updateInfo}
              {#if updateInfo}
                <IconButton
                  title={language.updatePlugin}
                  className="text-success"
                  onclick={async e => {
                    e.stopPropagation()
                    const v = await alertConfirm(language.pluginUpdateFoundInstallIt)
                    if (v) {
                      updatePlugin(plugin)
                    }
                  }}
                  icon={PlusIcon}
                />
              {/if}
            {/await}
          {/if}

          <Tooltip disabled={!pluginPowerLocked}>
            {#snippet trigger(props)}
              <span {...props} class="inline-flex">
                <IconButton
                  title={pluginPowerLabel}
                  active={pluginPoweredOn}
                  activeColor="primary"
                  disabled={pluginPowerLocked}
                  onclick={e => {
                    e.stopPropagation()
                    if (pluginPowerLocked) return
                    plugin.enabled = !plugin.enabled
                    DBState.db.plugins[index] = plugin
                    void loadPlugins()
                    void requestImmediateSave()
                  }}
                >
                  {#if pluginPoweredOn}
                    <PowerIcon />
                  {:else}
                    <PowerOffIcon />
                  {/if}
                </IconButton>
              </span>
            {/snippet}
            {pluginPowerLabel}
          </Tooltip>

          <IconButton
            title={language.managePluginPermissions}
            disabled={pluginUnsupported}
            onclick={e => {
              e.stopPropagation()
              void openPermissions(plugin)
            }}
            icon={ShieldIcon}
          />

          <IconButton
            title={language.editPlugin}
            onclick={e => {
              e.stopPropagation()
              openPluginScriptEditor(plugin)
            }}
            icon={SquarePenIcon}
          />

          <IconButton
            title={language.exportPlugin}
            onclick={async e => {
              e.stopPropagation()
              await downloadFile(sanitizeFileName(plugin.name, 'plugin', '.js'), plugin.script)
            }}
            icon={DownloadIcon}
          />

          <IconButton
            title={language.deletePlugin}
            tone="destructive"
            onclick={async e => {
              e.stopPropagation()
              const v = await alertConfirm(language.deleteConfirm(plugin.displayName ?? plugin.name))
              if (v) {
                try {
                  await deletePluginWithUndo(plugin.name)
                } catch (error) {
                  notifyError(error)
                }
              }
            }}
            icon={TrashIcon}
          />
        </IconButtonGroup>
      </div>
      {#if plugin.version === 1}
        <span class="text-danger text-xs">
          {language.pluginVersionWarn.replace('{{plugin_version}}', 'API V1').replace('{{required_version}}', 'API V3')}
        </span>
      {:else if hasVisibleParams(plugin) && showParams.includes(pluginKey(plugin, index))}
        <div class="flex flex-col bg-dark-900/50 p-3 rounded-md border border-darkborderc">
          {#each Object.keys(plugin.arguments) as arg (arg)}
            {#if !arg.startsWith('hidden_')}
              {#if typeof plugin?.argMeta?.[arg]?.divider === 'string'}
                {#if plugin?.argMeta?.[arg]?.divider}
                  <div class="flex items-center mt-6">
                    <div aria-hidden="true" class="w-full border-t border-darkborderc"></div>
                    <div class="relative flex justify-center">
                      <span class="px-2 text-sm text-textarea text-nowrap">
                        {plugin?.argMeta?.[arg]?.divider}
                      </span>
                    </div>
                    <div aria-hidden="true" class="w-full border-t border-darkborderc"></div>
                  </div>
                {:else}
                  <div aria-hidden="true" class="w-full border-t border-darkborderc mt-6"></div>
                {/if}
              {/if}
              <span class="mb-2 mt-6">{plugin?.argMeta?.[arg]?.name || arg}</span>
              {#if plugin?.argMeta?.[arg]?.description}
                <span class="mb-2 text-xs text-subtext">{plugin?.argMeta?.[arg]?.description}</span>
              {/if}
              {#if Array.isArray(plugin.arguments[arg])}
                <Select className="mt-2 mb-4" bind:value={DBState.db.plugins[index].realArg[arg] as string}>
                  {#each plugin.arguments[arg] as a}
                    <SelectOption value={a}>{a}</SelectOption>
                  {/each}
                </Select>
              {:else if plugin.arguments[arg] === 'string'}
                {#if plugin?.argMeta?.[arg]?.textarea}
                  <Textarea
                    commitMode="debounce"
                    className="mt-2"
                    popupTitle={`${pluginTitle(plugin)} · ${plugin?.argMeta?.[arg]?.name || arg}`}
                    bind:value={DBState.db.plugins[index].realArg[arg] as string}
                    placeholder={plugin?.argMeta?.[arg]?.placeholder}
                  />
                {:else if plugin?.argMeta?.[arg]?.radio}
                  <ChoiceGroup
                    className="mt-2"
                    value={String(DBState.db.plugins[index].realArg[arg] ?? '')}
                    options={radioOptions(plugin.argMeta[arg].radio)}
                    onValueChange={value => {
                      DBState.db.plugins[index].realArg[arg] = value
                    }}
                  />
                {:else}
                  <Input
                    commitMode="blur"
                    className="mt-2"
                    bind:value={DBState.db.plugins[index].realArg[arg] as string}
                    placeholder={plugin?.argMeta?.[arg]?.placeholder}
                  />
                {/if}
              {:else if plugin.arguments[arg] === 'int'}
                {#if plugin?.argMeta?.[arg]?.checkbox}
                  <Checkbox
                    check={DBState.db.plugins[index].realArg[arg] === '1'}
                    onChange={e => {
                      DBState.db.plugins[index].realArg[arg] = e ? '1' : '0'
                    }}
                    margin={false}
                    name={plugin?.argMeta?.[arg]?.checkbox === '1' ? language.enable : plugin?.argMeta?.[arg]?.checkbox}
                  />
                {:else if plugin?.argMeta?.[arg]?.radio}
                  <ChoiceGroup
                    className="mt-2"
                    value={String(DBState.db.plugins[index].realArg[arg] ?? '')}
                    options={radioOptions(plugin.argMeta[arg].radio)}
                    onValueChange={value => {
                      DBState.db.plugins[index].realArg[arg] = parseInt(value)
                    }}
                  />
                {:else}
                  <NumberInput
                    className="mt-2"
                    bind:value={DBState.db.plugins[index].realArg[arg] as number}
                    placeholder={plugin?.argMeta?.[arg]?.placeholder}
                  />
                {/if}
              {/if}
            {/if}
          {/each}
        </div>
      {/if}
    {/each}
  </SortableList>

  <span class="block text-danger text-xs mt-4">{language.pluginWarn}</span>
{/snippet}

{#if embedded}
  {@render content()}
{:else}
  <SettingPage title={language.plugin}>
    {@render content()}
  </SettingPage>
{/if}

<Dialog bind:open={localUrlsOpen} bodyClass="flex flex-col gap-4">
  {#snippet title()}{language.allowedLocalUrls}{/snippet}
  {#snippet description()}<span class="whitespace-pre-line">{language.allowedLocalUrlsHelp}</span>{/snippet}
  <form onsubmit={addLocalUrl}>
    <div class="flex gap-2">
      <Input
        inputmode="url"
        className={localUrlError ? 'border-danger!' : ''}
        aria-label={language.allowedLocalUrls}
        aria-describedby="local-url-message"
        aria-invalid={!!localUrlError}
        placeholder="http://127.0.0.1:8188"
        bind:value={localUrlInput}
        oninput={() => (localUrlError = '')}
      />
      <Button type="submit" variant="primary" disabled={!localUrlInput.trim()}>{language.add}</Button>
    </div>
    <p
      id="local-url-message"
      aria-live="polite"
      class={['text-xs not-empty:mt-1.5', localUrlError ? 'text-danger' : 'text-warning']}
    >
      {#if localUrlError}
        {localUrlError}
      {:else if allPortsPattern.test(localUrlInput.trim())}
        {language.allLocalPortsWarning}
      {/if}
    </p>
  </form>
  <SettingLayout variant="list" className="max-h-72 overflow-y-auto! overscroll-contain">
    <!-- Newest first, so an added URL appears next to the input. -->
    {#each DBState.db.allowedLocalUrls.toReversed() as url (url)}
      <SettingLayout variant="item">
        <span class="min-w-0 flex-1 wrap-anywhere text-sm">{url}</span>
        {#snippet control()}
          <IconButton
            title={language.remove}
            aria-label={`${language.remove} ${url}`}
            tone="destructive"
            icon={TrashIcon}
            onclick={() => updateLocalUrls(DBState.db.allowedLocalUrls.filter(item => item !== url))}
          />
        {/snippet}
      </SettingLayout>
    {:else}
      <EmptyState title={language.allowedLocalUrlsEmpty} description="" layout="inline" density="compact" />
    {/each}
  </SettingLayout>
</Dialog>

<Dialog
  bind:open={permissionOpen}
  size="lg"
  closable={!savingPermissions}
  dismissible={!savingPermissions}
  titleClass="wrap-anywhere"
  bodyClass="overflow-y-auto"
>
  {#snippet title()}{language.managePluginPermissions} · {permissionTitle}{/snippet}
  {#snippet description()}{language.help.pluginPermissions}{/snippet}
  <SettingsList spacing="spaced" className="items-start text-sm">
    {#each permissionEditor?.decisions ?? [] as row (row.permission)}
      <Checkbox
        name={language.pluginPermissionLabels[row.permission]}
        margin={false}
        check={row.granted}
        indeterminate={row.granted === undefined}
        onChange={() => (row.granted = row.granted ? undefined : row.granted === false)}
        disabled={savingPermissions}
      />
    {:else}
      <p class="text-subtext">{language.pluginPermissionsEmpty}</p>
    {/each}
  </SettingsList>
  {#snippet footer()}
    <Button
      variant="destructive"
      className="sm:mr-auto"
      disabled={savingPermissions || !permissionEditor?.decisions.some(row => row.original !== undefined)}
      onclick={() => savePermissions(true)}
    >
      {language.resetPluginPermission}
    </Button>
    <Button
      variant="primary"
      disabled={savingPermissions || !permissionChanges?.length}
      onclick={() => savePermissions()}
    >
      {language.save}
    </Button>
  {/snippet}
</Dialog>
