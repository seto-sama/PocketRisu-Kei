<script lang="ts">
    import { language } from 'src/lang';
    import { notifyError } from 'src/ts/alert.svelte';
    import { DBState } from 'src/ts/stores.svelte';
    import Switch from '../../../UI/components/Switch.svelte';
    import SettingRow from '../../Wrappers/SettingRow.svelte';

    async function onToggle(check: boolean) {
        DBState.db.notification = check;
        if (!check) {
            return;
        }
        let hasPermission = { state: 'denied' };
        try {
            hasPermission = await navigator.permissions.query({ name: 'notifications' });
        } catch (error) {
            // Some browsers do not support the Permissions API.
        }
        if (hasPermission.state === 'denied') {
            const permission = await Notification.requestPermission();
            if (permission === 'denied') {
                notifyError(language.permissionDenied);
                DBState.db.notification = false;
            }
        }
    }
</script>

<SettingRow title={language.browserNotification} description={language.help.descBrowserNotification}>
    {#snippet control()}
        <Switch checked={DBState.db.notification} onCheckedChange={onToggle} />
    {/snippet}
</SettingRow>
