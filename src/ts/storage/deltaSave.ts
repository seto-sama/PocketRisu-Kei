import { isRetryableSaveError } from './storageRequest'
import type { DeltaPatch } from './nodeStorage'

/** Settle an uncertain write before advancing its baseline or sending newer edits. */
export class DeltaSave<Snapshot, Result, Request = DeltaPatch> {
    private pending: { request: Request; snapshot: Snapshot } | null = null
    private send: (request: Request, snapshot: Snapshot) => Promise<Result>
    private acknowledge: (snapshot: Snapshot, result: Result) => void | Promise<void>

    constructor(
        send: (request: Request, snapshot: Snapshot) => Promise<Result>,
        acknowledge: (snapshot: Snapshot, result: Result) => void | Promise<void>,
    ) {
        this.send = send
        this.acknowledge = acknowledge
    }

    clear() {
        this.pending = null
    }

    get hasPending() {
        return this.pending !== null
    }

    async flush(): Promise<Result | undefined> {
        const pending = this.pending
        if (!pending) return
        try {
            const result = await this.send(pending.request, pending.snapshot)
            if (this.pending !== pending) return result
            await this.acknowledge(pending.snapshot, result)
            if (this.pending === pending) this.pending = null
            return result
        } catch (error) {
            if (!isRetryableSaveError(error) && this.pending === pending) this.pending = null
            throw error
        }
    }

    async save(request: Request, snapshot: Snapshot): Promise<Result | undefined> {
        if (this.pending) throw new Error('Pending delta must be settled before creating a new save')
        this.pending = { request, snapshot }
        return this.flush()
    }
}
