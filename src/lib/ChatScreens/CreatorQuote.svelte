<script lang="ts">
    import { XIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import MultiLangDisplay from '../UI/components/MultiLangDisplay.svelte'
    import IconButton from '../UI/components/IconButton.svelte'

    interface Props {
        onRemove: () => void
        quote: string
    }

    let { onRemove, quote }: Props = $props()
</script>

<div
    class="creator-quote-container flex w-full justify-center mt-4 max-w-100vw [.pocketrisu-standard_&]:px-0 md:[.pocketrisu-standard_&]:px-4"
>
    <div class="creator-quote w-5/6 max-w-80vw bg-darkbg rounded-md p-3 text-maintext text-sm">
        <h1 class="font-bold mb-2">
            {language.creatorNotes}
            <IconButton size="lg" className="float-right" onclick={onRemove}>
                <XIcon />
            </IconButton>
        </h1>
        <MultiLangDisplay value={quote} markdown={true} />
    </div>
</div>
