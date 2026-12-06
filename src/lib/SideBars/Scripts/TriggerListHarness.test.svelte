<script lang="ts">
    import { DBState } from 'src/ts/stores.svelte';
    import TriggerList from './TriggerList.svelte';
</script>

<TriggerList bind:value={DBState.db.characters[0].triggerscript} />
