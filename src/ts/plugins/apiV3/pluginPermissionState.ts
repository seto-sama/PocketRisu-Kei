export type PluginPermissionDesc =
    'fetchLogs' | 'db' | 'dbWrite' | 'mainDom' | 'replacer' | 'provider' | 'sendChat' | 'inlay'

export type PluginPermissionDecision = { granted: boolean; waited: boolean }

export class PluginPermissionDialogQueue {
    private chain: Promise<unknown> = Promise.resolve()

    /** `waited` includes the caller opening the dialog and callers queued behind it. */
    async request(
        resolve: () => Promise<boolean | undefined>,
        prompt: () => Promise<boolean>,
    ): Promise<PluginPermissionDecision> {
        const early = await resolve()
        if (early !== undefined) return { granted: early, waited: false }

        const run = this.chain.then(async () => {
            const current = await resolve()
            return current ?? prompt()
        })
        this.chain = run.catch(() => {})
        return { granted: await run, waited: true }
    }
}
