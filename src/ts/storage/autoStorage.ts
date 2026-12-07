import { entitiesToDatabase } from '../../../shared/entities.mjs'
import { isDebugEnabled } from 'src/ts/debug'
import {
    NodeStorage,
    type DatabaseSnapshot,
    type EntityPatch,
    type EntityTarget,
    type ExportBackupOptions,
    type BackupProgress,
    type ServerBackupEntry,
    type PatchItemResult,
    type FileFormat,
    type PluginStorageNamespace,
    type PluginStorageRequest,
    type PluginStorageResponse,
    type KeyPageOptions,
} from "./nodeStorage"

export class AutoStorage{
    realStorage:NodeStorage
    private bootstrapRevision: number | null = null

    async setItem(key:string, value:Uint8Array, etag?:string):Promise<string|null> {
        await this.realStorage.setItem(key, value, etag)
        return null
    }
    async getItem(key:string):Promise<Uint8Array> {
        return await this.realStorage.getItem(key)
    }
    async keys(prefix: string = '', options?: Omit<KeyPageOptions, 'withBytes'>):Promise<string[]>{
        await this.Init()
        return await this.realStorage.keys(prefix, options)
    }
    async keyPage(prefix: string = '', options?: KeyPageOptions) {
        await this.Init()
        return await this.realStorage.keyPage(prefix, options)
    }
    async removeItem(key:string){
        return await this.realStorage.removeItem(key)
    }

    async Init(){
        if(!this.realStorage){
            if (isDebugEnabled()) {
                console.debug("using node storage")
            }
            this.realStorage = new NodeStorage()
        }
    }

    async createAuth(): Promise<string> {
        await this.Init()
        return this.realStorage.createAuth()
    }

    async downloadBackupExport(
        opts?: ExportBackupOptions,
        onProgress?: (progress: BackupProgress) => void,
    ) {
        await this.Init()
        return this.realStorage.downloadBackupExport(opts, onProgress)
    }

    async downloadAsset(key: string, filename?: string) {
        await this.Init()
        return this.realStorage.downloadAsset(key, filename)
    }
    async settingsBackupEstimate() {
        await this.Init()
        return this.realStorage.settingsBackupEstimate()
    }

    async importBackup(file: Blob, onProgress?: (loaded: number, total: number) => void) {
        await this.Init()
        return this.realStorage.importBackup(file, onProgress)
    }

    async encodeFile(format: FileFormat, value: unknown) {
        await this.Init()
        return this.realStorage.encodeFile(format, value)
    }

    async decodeFile(format: FileFormat, bytes: Uint8Array) {
        await this.Init()
        return this.realStorage.decodeFile(format, bytes)
    }

    async getBootstrapDatabase<T = unknown>(): Promise<DatabaseSnapshot<T>> {
        await this.Init()
        const snapshot = await this.getEntitySnapshot()
        return { ...snapshot, database: snapshot.initialized ? entitiesToDatabase(snapshot.entries) as T : null }
    }

    async getEntitySnapshot(targets?: EntityTarget[]) {
        await this.Init()
        const snapshot = await this.realStorage.getEntityBootstrap(targets)
        if (!targets && (this.bootstrapRevision === null || snapshot.revision >= this.bootstrapRevision)) {
            this.bootstrapRevision = snapshot.revision
        }
        return snapshot
    }

    getBootstrapRevision() { return this.bootstrapRevision }

    async getPluginStorageStartupStats() {
        await this.Init()
        return this.realStorage.getPluginStorageStartupStats()
    }

    async pluginStorageRequest(namespace: PluginStorageNamespace, request: PluginStorageRequest): Promise<PluginStorageResponse> {
        await this.Init()
        return this.realStorage.pluginStorageRequest(namespace, request)
    }

    setPluginStorageExclusion(exclusion: Parameters<NodeStorage['setPluginStorageExclusion']>[0]) {
        this.realStorage.setPluginStorageExclusion(exclusion)
    }

    async initializeEntities<T>(database: T, expectedRevision = 0): Promise<PatchItemResult> {
        await this.Init()
        return this.realStorage.initializeEntities(database, expectedRevision)
    }

    async patchEntities(patchData: EntityPatch): Promise<PatchItemResult> {
        await this.Init()
        return this.realStorage.patchEntities(patchData)
    }

    getDbEtag(): string | null {
        return this.realStorage._lastDbEtag
    }

    setDbEtag(etag: string | null) {
        this.realStorage.setDbEtag(etag)
    }

    getDbRevision(): number | null {
        return this.realStorage._lastDbRevision
    }

    async getItems(keys: string[]) { return this.realStorage.getItems(keys) }
    async setItems(entries: {key: string, value: Uint8Array}[]) { return this.realStorage.setItems(entries) }

    async saveServerBackup(note = '', onProgress?: (progress: BackupProgress) => void) {
        await this.Init()
        return this.realStorage.saveServerBackup(note, onProgress)
    }
    async listServerBackups(onEntry: (entry: ServerBackupEntry) => void, signal?: AbortSignal) {
        await this.Init()
        return this.realStorage.listServerBackups(onEntry, signal)
    }
    async restoreServerBackup(filename: string, onProgress?: (bytes: number, totalBytes: number) => void) { await this.Init(); return this.realStorage.restoreServerBackup(filename, onProgress) }
    async restoreMissingServerBackupAssets(filename: string, onProgress?: (bytes: number, totalBytes: number) => void) { await this.Init(); return this.realStorage.restoreMissingServerBackupAssets(filename, onProgress) }
    async deleteServerBackup(filename: string) { await this.Init(); return this.realStorage.deleteServerBackup(filename) }
    async downloadServerBackup(filename: string) { await this.Init(); return this.realStorage.downloadServerBackup(filename) }

}

export const forageStorage = new AutoStorage()
