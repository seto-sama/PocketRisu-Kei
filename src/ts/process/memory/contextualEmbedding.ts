import { globalFetch } from 'src/ts/globalApi.svelte'
import { getDatabase } from 'src/ts/storage/database.svelte'
import type { VectorArray } from './hypamemory'

// Changing this hash invalidates every cached contextual embedding key.
function contextHash(texts: string[]): string {
    let h = 0x811c9dc5
    const s = texts.join('\0')
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i)
        h = Math.imul(h, 0x01000193)
    }
    return (h >>> 0).toString(36)
}

export interface ContextualEmbeddingProvider {
    readonly modelId: string
    embedDocumentGroups(groups: string[][]): Promise<VectorArray[][]>
    embedQueries(queries: string[]): Promise<VectorArray[]>
    getCacheKeySuffix(contextTexts?: string[]): string
}

export function isContextModel(model: string): boolean {
    return model === 'voyageContext3' || model === 'voyageContext4'
}

export function getContextProvider(model: string): ContextualEmbeddingProvider | null {
    switch (model) {
        case 'voyageContext3':
            return new VoyageContextProvider('voyage-context-3')
        case 'voyageContext4':
            return new VoyageContextProvider('voyage-context-4')
        default:
            return null
    }
}

const VOYAGE_API_URL = 'https://api.voyageai.com/v1/contextualizedembeddings'
const MAX_CHUNKS_PER_REQUEST = 16000
const MAX_INPUTS_PER_REQUEST = 1000

class VoyageContextProvider implements ContextualEmbeddingProvider {
    readonly modelId: 'voyage-context-3' | 'voyage-context-4'

    constructor(modelId: 'voyage-context-3' | 'voyage-context-4') {
        this.modelId = modelId
    }

    private getApiKey(): string {
        const db = getDatabase()
        const apiKey = db.voyageApiKey?.trim()
        if (!apiKey) {
            throw new Error('Voyage Context 3 requires a Voyage API Key')
        }
        return apiKey
    }

    async embedDocumentGroups(groups: string[][]): Promise<VectorArray[][]> {
        const apiKey = this.getApiKey()
        const batches = this.batchGroups(groups)
        const allResults: VectorArray[][] = new Array(groups.length)

        let groupOffset = 0
        for (const batch of batches) {
            const response = await globalFetch(VOYAGE_API_URL, {
                headers: {
                    Authorization: 'Bearer ' + apiKey,
                    'Content-Type': 'application/json',
                },
                body: {
                    model: this.modelId,
                    inputs: batch,
                    input_type: 'document',
                },
            })

            if (!response.ok || !response.data.data) {
                throw new Error(JSON.stringify(response.data))
            }

            for (let i = 0; i < batch.length; i++) {
                const groupEmbeddings: VectorArray[] = response.data.data[i].data.map(
                    (item: { embedding: VectorArray }) => item.embedding,
                )
                allResults[groupOffset + i] = groupEmbeddings
            }

            groupOffset += batch.length
        }

        return allResults
    }

    async embedQueries(queries: string[]): Promise<VectorArray[]> {
        const apiKey = this.getApiKey()
        const response = await globalFetch(VOYAGE_API_URL, {
            headers: {
                Authorization: 'Bearer ' + apiKey,
                'Content-Type': 'application/json',
            },
            body: {
                inputs: queries.map(s => [s]),
                model: this.modelId,
                input_type: 'query',
            },
        })

        if (!response.ok || !response.data.data) {
            throw new Error(JSON.stringify(response.data))
        }

        return response.data.data.map((group: { data: { embedding: VectorArray }[] }) => group.data[0].embedding)
    }

    getCacheKeySuffix(contextTexts?: string[]): string {
        const ctxPart = contextTexts && contextTexts.length > 1 ? `|ctx:${contextHash(contextTexts)}` : ''
        return `|${this.modelId}${ctxPart}`
    }

    private batchGroups(groups: string[][]): string[][][] {
        const batches: string[][][] = []
        let currentBatch: string[][] = []
        let currentChunkCount = 0

        for (const group of groups) {
            if (
                currentBatch.length > 0 &&
                (currentBatch.length + 1 > MAX_INPUTS_PER_REQUEST ||
                    currentChunkCount + group.length > MAX_CHUNKS_PER_REQUEST)
            ) {
                batches.push(currentBatch)
                currentBatch = []
                currentChunkCount = 0
            }
            currentBatch.push(group)
            currentChunkCount += group.length
        }

        if (currentBatch.length > 0) {
            batches.push(currentBatch)
        }

        return batches
    }
}
