import { beforeEach, describe, expect, it } from 'vitest'
import { applyDelta, DeltaConflictError } from '../../../shared/guardedDelta.mjs'
import {
    acknowledgeChatCommit,
    createChatCommitSnapshot,
    discardAllChatWorkingCopies,
    markChatWorkingCopyDirty,
    awaitChatGenerationCanonical,
    beginChatGenerationProjection,
    discardAllChatGenerationProjections,
    resolveChatGenerationCanonical,
    pruneChatServerStates,
    recordChatServerState,
    prepareChatGenerationInput,
} from './chatWorkingCopy'

describe('chat working copies', () => {
    beforeEach(() => {
        discardAllChatWorkingCopies()
        discardAllChatGenerationProjections()
        pruneChatServerStates([])
    })

    it('rejects a missing message ID without changing the live chat during save', () => {
        const chat = { id: 'room', message: [{ data: 'missing ID' }] } as any
        const before = structuredClone(chat)

        expect(() => createChatCommitSnapshot('character', chat)).toThrow()
        expect(chat).toEqual(before)
    })

    it('installs a cancelled reroll swipe even when its local projection was marked dirty', () => {
        const target = {
            chatId: 'target',
            role: 'char',
            data: 'old',
            swipes: ['old'],
            swipeId: 0,
        }
        const base = {
            id: 'room',
            message: [{ chatId: 'earlier', role: 'user', data: 'before' }, target],
        } as any
        beginChatGenerationProjection('character', base, {
            messageChatId: 'generated',
            rerollSnapshot: { targetMessage: target },
        })
        const local = structuredClone(base)
        local.message[1] = { chatId: 'generated', role: 'char', data: 'live partial' }
        markChatWorkingCopyDirty('character', 'room', 'input-etag')
        awaitChatGenerationCanonical('character', 'room')

        const canonical = structuredClone(base)
        canonical.message[1] = {
            chatId: 'generated',
            role: 'char',
            data: 'cancelled partial',
            swipes: ['old', 'cancelled partial'],
            swipeId: 1,
        }
        const resolved = resolveChatGenerationCanonical('character', local, canonical, 'canonical-etag')

        expect(resolved).toEqual(canonical)
    })

    it('rebases a real earlier-message edit over the terminal canonical target', () => {
        const base = {
            id: 'room',
            message: [
                { chatId: 'earlier', role: 'user', data: 'before' },
                { chatId: 'target', role: 'char', data: 'old' },
            ],
        } as any
        beginChatGenerationProjection('character', base, {
            messageChatId: 'generated',
            rerollSnapshot: { targetMessage: base.message[1] },
        })
        const local = structuredClone(base)
        local.message[0].data = 'edited locally'
        local.message[1] = { chatId: 'generated', role: 'char', data: 'live partial' }
        markChatWorkingCopyDirty('character', 'room', 'input-etag')
        awaitChatGenerationCanonical('character', 'room')

        const canonical = structuredClone(base)
        canonical.message[1] = { chatId: 'generated', role: 'char', data: 'server partial' }
        const resolved = resolveChatGenerationCanonical('character', local, canonical, 'canonical-etag')

        expect(resolved.message).toEqual([
            { chatId: 'earlier', role: 'user', data: 'edited locally' },
            { chatId: 'generated', role: 'char', data: 'server partial' },
        ])
        const snapshot = createChatCommitSnapshot('character', resolved, 'ignored')
        expect(applyDelta(canonical, snapshot.changes)).toEqual(resolved)
    })

    it.each([false, true])(
        'commits hook effects without saving the generated message or trimming reroll history (reroll=%s)',
        reroll => {
            const base = {
                id: 'room',
                message: [
                    { chatId: 'user', role: 'user', data: 'question' },
                    ...(reroll
                        ? [
                              { chatId: 'target', role: 'char', data: 'old answer', swipes: ['old answer'] },
                              { chatId: 'comment', role: 'user', data: 'note', isComment: true },
                          ]
                        : []),
                ],
                scriptstate: { $state: 'input' },
            } as any
            recordChatServerState('character', base, 'input')
            const submitted = { ...structuredClone(base), note: 'submitted note' }
            const input = createChatCommitSnapshot('character', submitted)
            const prepared = structuredClone(submitted)
            prepared.scriptstate.$state = 'prepared'
            prepared.message = [
                { ...prepared.message[0], data: 'prepared question' },
                { chatId: 'generated', role: 'char', data: '' },
            ]
            prepared.isStreaming = true

            const preparedInput = prepareChatGenerationInput(input.chat, prepared, {
                messageChatId: 'generated',
                rerollSnapshot: reroll
                    ? {
                          targetMessage: base.message[1],
                          trailingMessages: [base.message[2]],
                      }
                    : undefined,
            })
            const expected = {
                ...submitted,
                scriptstate: prepared.scriptstate,
                message: [{ ...base.message[0], data: 'prepared question' }, ...base.message.slice(1)],
            }

            const commit = createChatCommitSnapshot('character', preparedInput)
            expect(applyDelta(base, commit.changes)).toEqual(expected)
        },
    )

    it('keeps a local variable edit alongside the completed generation state', () => {
        const input = {
            id: 'room',
            message: [{ chatId: 'user', role: 'user', data: 'question' }],
            scriptstate: { $state: '{"turn":1,"days":2}', $display: 'full' },
        } as any
        // Lua start hooks can reorder serialized state keys.
        const prepared = structuredClone(input)
        prepared.scriptstate.$state = '{"days":2,"turn":1}'
        recordChatServerState('character', prepared, 'prepared')
        beginChatGenerationProjection('character', prepared, { messageChatId: 'generated' })
        const local = structuredClone(prepared)
        local.message.push({ chatId: 'generated', role: 'char', data: 'preview' })
        local.scriptstate.$display = 'compact'
        markChatWorkingCopyDirty('character', 'room', 'prepared')
        const canonical = structuredClone(prepared)
        canonical.scriptstate.$state = '{"turn":2,"days":3}'
        canonical.message.push({ chatId: 'generated', role: 'char', data: 'finished' })
        awaitChatGenerationCanonical('character', 'room')

        const merged = resolveChatGenerationCanonical('character', local, canonical, 'completed')

        expect(merged.scriptstate).toEqual({ ...canonical.scriptstate, $display: 'compact' })
        expect(merged.message).toEqual(canonical.message)
        expect(applyDelta(canonical, createChatCommitSnapshot('character', merged).changes)).toEqual(merged)
    })

    it.each([false, true])('autosaves only user edits and preserves reversions (reroll=%s)', reroll => {
        const initialMessages = [
            { chatId: 'user', role: 'user', data: 'question' },
            ...(reroll
                ? [
                      { chatId: 'previous', role: 'char', data: 'previous reply' },
                      { chatId: 'comment', role: 'user', data: 'note', isComment: true },
                  ]
                : []),
        ]
        let server = {
            id: 'room',
            message: structuredClone(initialMessages),
            scriptstate: { $state: 'prepared', $display: 'full' },
        } as any
        const initialServer = structuredClone(server)
        recordChatServerState('character', server, 'input')
        const prepared = structuredClone(server)
        if (reroll) prepared.message = prepared.message.slice(0, 1)
        beginChatGenerationProjection('character', prepared, {
            messageChatId: 'generated',
            rerollSnapshot: reroll
                ? {
                      targetMessage: initialMessages[1],
                      trailingMessages: [initialMessages[2]],
                  }
                : undefined,
        })
        const local = structuredClone(prepared)
        local.message.push({ chatId: 'generated', role: 'char', data: 'preview' })
        const save = () => {
            markChatWorkingCopyDirty('character', 'room')
            const snapshot = createChatCommitSnapshot('character', local)
            server = applyDelta(server, snapshot.changes)
            acknowledgeChatCommit(snapshot, 'saved')
            return snapshot
        }

        save()
        expect(server).toEqual(initialServer)
        local.scriptstate.$display = 'compact'
        save()
        expect(server.scriptstate).toEqual({ $state: 'prepared', $display: 'compact' })
        local.scriptstate.$state = 'user state'
        const changed = save()
        expect(() =>
            applyDelta({ ...server, scriptstate: { ...server.scriptstate, $state: 'server state' } }, changed.changes),
        ).toThrow(DeltaConflictError)
        local.scriptstate = { ...prepared.scriptstate }
        save()
        expect(server.scriptstate).toEqual(prepared.scriptstate)
        expect(server.message).toEqual(initialMessages)
    })

    it('retains a same-message conflict through terminal generation handoff', () => {
        const base = {
            id: 'room',
            message: [{ chatId: 'earlier', role: 'user', data: 'before' }],
        } as any
        recordChatServerState('character', base, 'base')
        beginChatGenerationProjection('character', base, { messageChatId: 'generated' })
        const local = structuredClone(base)
        local.message[0].data = 'local edit'
        markChatWorkingCopyDirty('character', 'room', 'base')
        awaitChatGenerationCanonical('character', 'room')
        const canonical = structuredClone(base)
        canonical.message[0].data = 'server edit'
        canonical.message.push({ chatId: 'generated', role: 'char', data: 'result' })
        const merged = resolveChatGenerationCanonical('character', local, canonical, 'canonical')
        expect(merged.message).toEqual([local.message[0], canonical.message[1]])
        expect(() => applyDelta(canonical, createChatCommitSnapshot('character', merged).changes)).toThrow(
            DeltaConflictError,
        )
    })
})
