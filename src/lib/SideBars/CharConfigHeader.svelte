<script lang="ts">
    import {
        ActivityIcon,
        BookIcon,
        BracesIcon,
        Share2Icon,
        SmileIcon,
        UserIcon,
        WrenchIcon,
    } from "@lucide/svelte";
    import { language } from "src/lang";
    import { uiState, selIdState } from "src/ts/stores.svelte";
    import { DBState } from "src/ts/stores.svelte";
    import IconTabs from "../UI/components/IconTabs.svelte";

    interface Props {
        devTool: boolean;
        onDevToolChange: (active: boolean) => void;
    }

    let { devTool, onDevToolChange }: Props = $props();
    const character = $derived(DBState.db.characters[selIdState.selId]);
    const canEdit = $derived(character?.type !== "character" || character.license !== "private");
    const isCharacter = $derived(character?.type === "character");

    const tabs = $derived([
        ...(canEdit ? [
            { value: "0", icon: UserIcon },
            { value: "1", icon: SmileIcon },
            { value: "3", icon: BookIcon },
            ...(isCharacter ? [{ value: "4", icon: BracesIcon }] : []),
            { value: "2", icon: ActivityIcon },
            ...(isCharacter ? [{ value: "6", icon: Share2Icon }] : []),
        ] : []),
        { value: "devtool", icon: WrenchIcon, label: language.devTools, className: "ml-auto" },
    ]);

    function selectTab(value: string) {
        if (value === "devtool") {
            onDevToolChange(true);
            return;
        }
        uiState.charConfigSubMenu = Number(value);
        onDevToolChange(false);
    }
</script>

<IconTabs value={devTool ? "devtool" : String(uiState.charConfigSubMenu)} {tabs} onValueChange={selectTab} />
