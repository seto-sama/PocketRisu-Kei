import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RevenantWorkflow, RevenantWorkflowContext } from '../types'
import {
    getLocalRevenantWorkflow,
    beginImageGenerationWorkflow,
    beginRevenantWorkflow,
    completeChatGenerationPreModelPlan,
    createChatGenerationWorkflowPlan,
    createRevenantWorkflowResumeMetadata,
    finishRevenantWorkflow,
    getActiveRevenantWorkflow,
    getRevenantWorkflow,
    getRevenantWorkflowResumeContext,
    RevenantWorkflowBusyError,
} from './workflow'
import { configureRevenantGenerationClient } from '../transport/client'

const requestContext = { schemaVersion: 1, kind: 'llm-request', target: {} } satisfies RevenantWorkflowContext

function workflowWithMetadata(metadata?: Record<string, unknown>): RevenantWorkflow {
    return {
        workflowId: 'workflow-1',
        characterId: 'character-1',
        roomId: 'room-1',
        planVersion: 1,
        status: 'active',
        createdAt: 1,
        updatedAt: 1,
        steps: [
            {
                key: 'prompt.build',
                kind: 'prompt.build',
                recoveryPolicy: 'resume',
                status: 'pending',
                order: 0,
                metadata,
                updatedAt: 1,
                executions: [],
            },
        ],
    }
}

configureRevenantGenerationClient({
    createAuth: async () => 'auth',
    getSyncClientId: () => 'client-1',
})

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('revenant workflow resume checkpoint', () => {
    it('marks local preparation complete before model dispatch', () => {
        const plan = completeChatGenerationPreModelPlan(
            createChatGenerationWorkflowPlan({
                resumeContext: {
                    version: 1,
                    chatProcessIndex: -1,
                    messageChatId: 'message-1',
                },
                hypaEnabled: false,
                pluginProvider: false,
            }),
        )

        expect(plan.find(step => step.key === 'input.commit')?.status).toBeUndefined()
        expect(plan.find(step => step.key === 'trigger.start')?.status).toBe('completed')
        expect(plan.find(step => step.key === 'memory.hypav3')?.status).toBe('skipped')
        expect(plan.find(step => step.key === 'prompt.build')?.status).toBe('completed')
        expect(plan.find(step => step.key === 'model.main')?.status).toBeUndefined()
    })

    it('keeps server-planned Hypa pending while marking local prompt assembly complete', () => {
        const plan = completeChatGenerationPreModelPlan(
            createChatGenerationWorkflowPlan({
                resumeContext: { version: 1, chatProcessIndex: -1, messageChatId: 'message' },
                hypaEnabled: true,
                pluginProvider: false,
            }),
            true,
        )
        expect(plan.find(step => step.key === 'memory.hypav3')?.status).toBe('pending')
        expect(plan.find(step => step.key === 'prompt.build')?.status).toBe('completed')
    })

    it('round-trips the stable main message identity', () => {
        const metadata = createRevenantWorkflowResumeMetadata({
            version: 1,
            chatProcessIndex: -1,
            messageChatId: 'message-1',
        })

        expect(getRevenantWorkflowResumeContext(workflowWithMetadata(metadata))).toEqual({
            version: 1,
            chatProcessIndex: -1,
            messageChatId: 'message-1',
            rerollSnapshot: undefined,
        })
    })

    it('rejects an incomplete checkpoint instead of guessing', () => {
        expect(
            getRevenantWorkflowResumeContext(
                workflowWithMetadata({
                    version: 1,
                    chatProcessIndex: -1,
                }),
            ),
        ).toBeUndefined()
    })
})

describe('manual image workflow', () => {
    it('uses a separate workflow room and durable target/message identifiers', async () => {
        let submitted!: Parameters<typeof beginRevenantWorkflow>[0]
        vi.stubGlobal(
            'fetch',
            vi.fn(async (_url: string, init?: RequestInit) => {
                submitted = JSON.parse(String(init?.body))
                return new Response(
                    JSON.stringify({
                        workflow: {
                            workflowId: 'image-workflow-1',
                            characterId: submitted.characterId,
                            roomId: submitted.roomId,
                            planVersion: 1,
                            context: submitted.context,
                            status: 'active',
                            steps: [],
                            createdAt: 1,
                            updatedAt: 1,
                        },
                    }),
                    { status: 200, headers: { 'content-type': 'application/json' } },
                )
            }),
        )

        await beginImageGenerationWorkflow({
            characterId: 'character-1',
            roomId: 'room-1',
            prompt: 'portrait',
            negativePrompt: 'blur',
            name: 'Scene sketch',
            characters: [{ prompt: 'red hair', x: 0.2 }],
            use_coords: false,
            seed: 42,
            preset: { tagBundleNames: ['Miku'], sceneName: 'smile' },
            label: 'NovelAI',
            projection: 'append',
        })

        expect(submitted.roomId).toBe('image-generation:room-1')
        expect(submitted.plan).toEqual([expect.objectContaining({ key: 'image.generate' })])
        expect(submitted.context).toMatchObject({
            kind: 'image-generation',
            preset: { tagBundleNames: ['Miku'], sceneName: 'smile' },
            target: { characterId: 'character-1', roomId: 'room-1' },
            prompt: 'portrait',
            negativePrompt: 'blur',
            name: 'Scene sketch',
            characters: [{ prompt: 'red hair', x: 0.2 }],
            use_coords: false,
            seed: 42,
            label: 'NovelAI',
            operationId: expect.any(String),
            messageId: expect.any(String),
        })

        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ workflow: null })))
        await expect(getActiveRevenantWorkflow('character-1', 'image-generation:room-1')).resolves.toBeUndefined()
        expect(getLocalRevenantWorkflow('character-1', 'image-generation:room-1')).toBeUndefined()
    })
})

describe('active workflow client state', () => {
    it('tracks one active main workflow independently for each room', async () => {
        const first = workflowWithMetadata()
        const second = {
            ...workflowWithMetadata(),
            workflowId: 'workflow-2',
            roomId: 'room-2',
        }
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(Response.json({ workflow: first }))
            .mockResolvedValueOnce(Response.json({ workflow: second }))
            .mockResolvedValueOnce(Response.json({ workflow: null }))
            .mockResolvedValueOnce(Response.json({ workflow: null }))
        vi.stubGlobal('fetch', fetchMock)

        await getActiveRevenantWorkflow('character-1', 'room-1')
        await getActiveRevenantWorkflow('character-1', 'room-2')
        expect(getLocalRevenantWorkflow('character-1', 'room-1')).toEqual(first)
        expect(getLocalRevenantWorkflow('character-1', 'room-2')).toEqual(second)

        await getActiveRevenantWorkflow('character-1', 'room-1')
        await getActiveRevenantWorkflow('character-1', 'room-2')
        expect(getLocalRevenantWorkflow('character-1', 'room-1')).toBeUndefined()
        expect(getLocalRevenantWorkflow('character-1', 'room-2')).toBeUndefined()
    })

    it('loads a terminal workflow so another device can apply cancellation UI state', async () => {
        const workflow = { ...workflowWithMetadata(), status: 'cancelled' as const }
        vi.stubGlobal(
            'fetch',
            vi
                .fn()
                .mockResolvedValueOnce(Response.json({ workflow: workflowWithMetadata() }))
                .mockResolvedValueOnce(Response.json({ workflow })),
        )

        await getActiveRevenantWorkflow('character-1', 'room-1')
        await expect(getRevenantWorkflow('workflow-1')).resolves.toEqual(workflow)
        expect(getLocalRevenantWorkflow('character-1', 'room-1')).toBeUndefined()
    })

    it('cancels from any reconnected client', async () => {
        const workflow = workflowWithMetadata()
        const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            if (String(input).includes('/active?')) {
                return Response.json({ workflow })
            }
            expect(String(input)).toBe('/api/generation/zodiacs/workflow-1/finish')
            expect(init?.method).toBe('POST')
            expect(JSON.parse(String(init?.body))).toEqual({ status: 'cancelled' })
            expect(new Headers(init?.headers).get('risu-auth')).toBe('auth')
            expect(new Headers(init?.headers).get('x-sync-client-id')).toBe('client-1')
            return Response.json({ success: true })
        })
        vi.stubGlobal('fetch', fetchMock)

        await getActiveRevenantWorkflow('character-1', 'room-1')
        await finishRevenantWorkflow('workflow-1', 'cancelled')

        expect(getLocalRevenantWorkflow('character-1', 'room-1')).toBeUndefined()
    })

    it('accepts a lost finish response when the durable workflow is terminal', async () => {
        const cancelled = { ...workflowWithMetadata(), status: 'cancelled' as const }
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(new Response('Bad gateway', { status: 502 }))
            .mockResolvedValueOnce(Response.json({ workflow: cancelled }))
        vi.stubGlobal('fetch', fetchMock)

        await expect(finishRevenantWorkflow('workflow-1', 'cancelled')).resolves.toBeUndefined()
        expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/generation/zodiacs/workflow-1', expect.anything())
    })

    it('keeps the finish error when the durable workflow is still active', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValueOnce(new Response('Bad gateway', { status: 502 }))
            .mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        workflow: workflowWithMetadata(),
                    }),
                    { status: 200 },
                ),
            )
        vi.stubGlobal('fetch', fetchMock)

        await expect(finishRevenantWorkflow('workflow-1', 'cancelled')).rejects.toThrow(
            'Failed to finish generation workflow: 502',
        )
    })

    it('surfaces an input commit conflict instead of misclassifying it as a busy room', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(
                new Response(
                    JSON.stringify({
                        error: 'Chat changed before the generation input was committed',
                    }),
                    { status: 409 },
                ),
            ),
        )

        await expect(
            beginRevenantWorkflow({
                characterId: 'character-1',
                roomId: 'room-1',
                plan: [{ key: 'input.commit', kind: 'input.chat.commit', recoveryPolicy: 'resume' }],
                context: requestContext,
            }),
        ).rejects.toThrow('Chat changed before the generation input was committed')
    })

    it('reports the global workflow limit without treating it as a room conflict', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(
                new Response(
                    JSON.stringify({
                        code: 'REVENANT_WORKFLOW_LIMIT',
                        error: 'Too many active Revenant workflows',
                        details: { limit: 32 },
                    }),
                    { status: 429 },
                ),
            ),
        )

        const error = await beginRevenantWorkflow({
            characterId: 'character-overflow',
            roomId: 'room-overflow',
            plan: [{ key: 'model.main', kind: 'model.main', recoveryPolicy: 'replay_output' }],
            context: requestContext,
        }).catch(caught => caught)

        expect(error).not.toBeInstanceOf(RevenantWorkflowBusyError)
        expect(error).toMatchObject({
            status: 429,
            code: 'REVENANT_WORKFLOW_LIMIT',
            details: { limit: 32 },
        })
    })

    it('preserves the remaining registration grace period for an abandoned setup', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(
                new Response(
                    JSON.stringify({
                        error: 'A generation workflow is already active for this room',
                        busyReason: 'main_job_unregistered',
                        retryAfterMs: 17_750,
                    }),
                    { status: 409 },
                ),
            ),
        )

        const error = await beginRevenantWorkflow({
            characterId: 'character-1',
            roomId: 'room-1',
            plan: [{ key: 'input.commit', kind: 'input.chat.commit', recoveryPolicy: 'resume' }],
            context: requestContext,
        }).catch(caught => caught)

        expect(error).toBeInstanceOf(RevenantWorkflowBusyError)
        expect(error.retryAfterMs).toBe(17_750)
    })
})
