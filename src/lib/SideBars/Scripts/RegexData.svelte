<script lang="ts">
    import { TrashIcon } from "@lucide/svelte";
    import { language } from "src/lang";
    import { invalidateDisplay } from "src/ts/stores.svelte";
    import { alertConfirm } from "src/ts/alert.svelte";
    import type { customscript } from "src/ts/storage/database.svelte";
    import Input from "../../UI/components/Input.svelte";
    import Textarea from "../../UI/components/Textarea.svelte";
    import NumberInput from "../../UI/components/NumberInput.svelte";
    import Switch from "../../UI/components/Switch.svelte";
    import DisclosureList from "../../UI/components/DisclosureList.svelte";
    import Help from "src/lib/Others/Help.svelte";
    import IconButton from "../../UI/components/IconButton.svelte";
    import type { IconButtonSize } from "../../UI/components/IconButton.svelte";
    import type { ActiveRegexScriptType } from "./regexScriptGroups";
    import ChoiceGroup from "../../UI/components/ChoiceGroup.svelte";
    interface Props {
        value: customscript;
        selectedTypes?: string[];
        onToggleType?: (type: ActiveRegexScriptType | 'disabled') => void;
        onSharedChange?: () => void;
        onRemove?: () => void;
        onClose?: () => void;
        onOpen?: () => void;
        isOpen?: boolean;
        idx: number;
        embedded?: boolean;
        actionIconSize?: IconButtonSize;
    }

    let {
        value = $bindable(),
        selectedTypes = [],
        onToggleType = () => {},
        onSharedChange = () => {},
        onRemove = () => {},
        onClose = () => {},
        onOpen = () => {},
        isOpen = false,
        idx,
        embedded = false,
        actionIconSize = 'default',
    }: Props = $props();

    const ensureFlag = () => {
        value.flag ??= 'g'
    }

    const checkFlagContain = (flag:string, matchFlag:string = value.flag ?? 'g') => {
        if(flag.length === 1){
            matchFlag = matchFlag.replace(/<(.+?)>/g, '')
        }
        return matchFlag.includes(flag)
    }

    const toggleFlag = (flag:string) => {
        ensureFlag()
        if(checkFlagContain(flag, value.flag)){
            value.flag = value.flag.replace(flag, '')
        }
        else{
            value.flag += flag
        }
        onSharedChange()
    }

    const getOrder = (flag:string = value.flag ?? 'g') => {
        const order = flag.match(/<order (-?\d+)>/)?.[1]
        if(order === undefined || order === null){
            return 0
        }
        return parseInt(order)
    }

    const changeOrder = (order:number) => {
        ensureFlag()
        if(value.flag.includes('<order')){
            value.flag = value.flag.replace(/<order (-?\d+)>/, `<order ${order}>`)
        }
        else{
            value.flag += `<order ${order}>`
        }
        onSharedChange()
    }

    const flags = [
        //Vanila JS flags
        ['Global (g)', 'g'],
        ['Case Insensitive (i)', 'i'],
        ['Multi Line (m)', 'm'],
        ['Unicode (u)', 'u'],
        ['Dot All (s)', 's'],

        //Custom flags
        ['Move Top', '<move_top>'],
        ['Move Bottom', '<move_bottom>'],
        ['Repeat Back', '<repeat_back>'],
        ['IN CBS Parsing', '<cbs>'],
        ['No Newline Subfix', '<no_end_nl>'],
    ]

    let selectedFlags = $derived(flags
        .filter(([, flag]) => checkFlagContain(flag, value.flag))
        .map(([, flag]) => flag)
    )

    function updateSelectedFlags(nextFlags: string[]) {
        const changedFlag = flags.find(([, flag]) => nextFlags.includes(flag) !== checkFlagContain(flag, value.flag))?.[1]
        if (changedFlag) toggleFlag(changedFlag)
    }

    const scriptTypes = [
        ['editinput', language.editInput],
        ['editoutput', language.editOutput],
        ['editprocess', language.editProcess],
        ['editdisplay', language.editDisplay],
        ['edittrans', language.editTranslationDisplay],
        ['disabled', language.disabled],
    ] as const

    const flagOptions = flags.map(([label, value]) => ({ value, label }))
    const scriptTypeOptions = scriptTypes.map(([value, label]) => ({ value, label }))

    const isTypeSelected = (type:string) => selectedTypes.includes(type)

    function updateSelectedTypes(nextTypes: string[]) {
        const changedType = scriptTypes.find(([type]) => nextTypes.includes(type) !== isTypeSelected(type))?.[0];
        if (!changedType) return;

        onToggleType(changedType);
        invalidateDisplay();
    }

    function toggleOpen(){
        if(isOpen){
            onClose()
        } else {
            onOpen()
        }
    }
</script>

<DisclosureList
    variant="item"
    open={isOpen}
    onToggle={toggleOpen}
    dividerTone={embedded ? 'muted' : 'default'}
    data-disclosure-drag-name={value.comment.length === 0 ? 'Unnamed Script' : value.comment}
    data-risu-idx={idx}
>
    {#snippet header()}
        <span>{value.comment.length === 0 ? 'Unnamed Script' : value.comment}</span>
    {/snippet}
    {#snippet actions()}
        <IconButton size={actionIconSize} tone="destructive" data-disclosure-action="delete" aria-label={language.remove} onclick={async () => {
            const d = await alertConfirm(language.removeConfirm + value.comment)
            if(d){
                onRemove()
            }
        }}>
            <TrashIcon />
        </IconButton>
    {/snippet}

    <div data-disclosure-field>
        <div data-disclosure-label>{language.name}</div>
        <div data-disclosure-control>
            <Input bind:value={value.comment} oninput={(e) => {
                value.comment = e.currentTarget.value
                onSharedChange()
            }} onchange={(e) => {
                invalidateDisplay()
            }} />
        </div>
    </div>
    <div data-disclosure-field>
        <div data-disclosure-label>{language.regexTarget}</div>
        <div data-disclosure-control>
            <Input bind:value={value.in} oninput={(e) => {
                value.in = e.currentTarget.value
                onSharedChange()
            }} />
        </div>
    </div>
    <div data-disclosure-field>
        <div data-disclosure-label>{language.regexOutput}</div>
        <div data-disclosure-control>
            <Textarea autocomplete="off" bind:value={value.out} onInput={(e) => {
                onSharedChange()
                invalidateDisplay()
            }} />
        </div>
    </div>

    <div data-disclosure-field>
        <div data-disclosure-label>{language.scriptType}</div>
        <div data-disclosure-control>
            <ChoiceGroup
                mode="multiple"
                variant="grid"
                size="md"
                columns={2}
                activeColor="selected"
                values={selectedTypes}
                options={scriptTypeOptions}
                onValuesChange={updateSelectedTypes}
            />
        </div>
    </div>

    <div data-disclosure-row>
        <span class="text-sm text-maintext">FLAGS</span>
        <Switch
            checked={!!value.ableFlag}
            onCheckedChange={(checked) => {
                value.ableFlag = checked
                if(checked && !value.flag){
                    value.flag = 'g'
                }
                onSharedChange()
            }}
        />
    </div>
    {#if value.ableFlag}
        <div>
            <ChoiceGroup
                mode="multiple"
                variant="grid"
                size="md"
                columns={2}
                activeColor="selected"
                values={selectedFlags}
                options={flagOptions}
                onValuesChange={updateSelectedFlags}
                className="mt-2 mb-2"
            />

            <div data-disclosure-row>
                <span class="flex items-center text-sm text-maintext">
                    {language.insertOrder}
                    <Help key="regexOrder"/>
                </span>
                <NumberInput
                    className="w-(--risu-control-width) h-8 text-sm"
                    size="sm"
                    value={getOrder(value.flag)}
                    onChange={(e) => {
                        changeOrder(parseInt(e.currentTarget.value))
                    }}
                />
            </div>
        </div>
    {/if}
</DisclosureList>
