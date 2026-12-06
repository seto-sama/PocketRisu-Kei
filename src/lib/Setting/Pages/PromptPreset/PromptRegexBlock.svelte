<script lang="ts">
    import { DownloadIcon, UploadIcon, PlusIcon } from "@lucide/svelte";
    import { language } from "src/lang";
    import { DBState } from "src/ts/stores.svelte";
    import { exportRegex, importRegex } from "src/ts/process/scripts";
    import RegexList from "src/lib/SideBars/Scripts/RegexList.svelte";
    import Input from "../../../UI/components/Input.svelte";
    import SettingLayout from "src/lib/Setting/Wrappers/SettingLayout.svelte";
    import IconButton from "../../../UI/components/IconButton.svelte";
    import IconButtonGroup from "../../../UI/components/IconButtonGroup.svelte";
    import ActionBar from "../../../UI/components/ActionBar.svelte";
    import RemoveAllButton from "../../../UI/components/RemoveAllButton.svelte";

    let search = $state('');

    function addRegex() {
        DBState.db.presetRegex = [
            ...DBState.db.presetRegex,
            { comment: '', in: '', out: '', type: 'editinput' as const },
        ];
    }

    async function importPresetRegex() {
        DBState.db.presetRegex = await importRegex(DBState.db.presetRegex);
    }
</script>

<SettingLayout variant="search" className="mb-4">
    <Input bind:value={search} placeholder={language.presetRegexSearchPlaceholder} />
</SettingLayout>

<RegexList bind:value={DBState.db.presetRegex} embedded {search} />

<ActionBar mode="footer">
    <IconButtonGroup>
        <IconButton onclick={addRegex} aria-label={language.add}>
            <PlusIcon />
        </IconButton>
        <IconButton onclick={() => exportRegex(DBState.db.presetRegex)} aria-label={language.export}>
            <DownloadIcon />
        </IconButton>
        <IconButton onclick={importPresetRegex} data-file-picker aria-label={language.import}>
            <UploadIcon />
        </IconButton>
    </IconButtonGroup>
    <RemoveAllButton value={DBState.db.presetRegex} target={language.presetRegexScript} />
</ActionBar>
