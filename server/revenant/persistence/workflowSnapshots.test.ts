import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { setSaveDir } from '../../saveDir.js'

let repo: typeof import('./repository.js')
let db: typeof import('./connection.js').db
const directory = mkdtempSync(join(tmpdir(), 'revenant-snapshots-'))

beforeAll(async () => {
    setSaveDir(directory)
    repo = await import('./repository.js')
    db = (await import('./connection.js')).db
})

afterAll(() => {
    db?.close()
    rmSync(directory, { recursive: true, force: true })
})

const keys = ['output.transform', 'trigger.output', 'postprocess']
const chat = { id: 'room', message: [{ data: '테스트 🌙'.repeat(4096) }] }

function createWorkflow(workflowId: string, inputChat = chat) {
    repo.createGenerationWorkflow({
        workflowId, characterId: 'character', roomId: workflowId,
        context: { kind: 'chat-generation' }, inputChat,
        plan: keys.map((key, order) => ({
            key, order, kind: key, recoveryPolicy: 'resume', status: 'pending',
        })),
    })
}

it('compresses the input and latest checkpoint while retaining earlier step results', () => {
    const id = 'completed'
    createWorkflow(id)
    const steps = () => repo.getGenerationWorkflow(id)!.steps!
    for (const key of keys) {
        repo.updateGenerationWorkflowStep(id, key, { status: 'completed', metadata: { chat, text: key } })
        expect(steps().filter(step => step.metadata?.chat).map(step => step.key)).toEqual([key])
    }

    const rawBytes = Buffer.byteLength(JSON.stringify(chat))
    const sizes = db.prepare(`
        SELECT octet_length(input_chat) AS input,
            (SELECT sum(octet_length(metadata)) FROM zodiac_steps WHERE zodiac_id = ?) AS checkpoints
        FROM hesperides WHERE zodiac_id = ?
    `).get(id, id)!
    expect(sizes.input).toBeLessThan(rawBytes)
    expect(sizes.checkpoints).toBeLessThan(rawBytes)
    expect(repo.getGenerationWorkflowInputChat(id)).toEqual(chat)
    expect(steps().at(-1)?.metadata.chat).toEqual(chat)

    repo.finishGenerationWorkflow(id, 'completed')
    expect(repo.getGenerationWorkflowInputChat(id)).toBeUndefined()
    expect(steps().map(step => step.metadata)).toEqual(keys.map(text => ({ text })))
})

it('recovers each compact checkpoint from the durable input after earlier steps are released', () => {
    const id = 'resume'
    const inputChat = {
        id: 'room',
        message: Array.from({ length: 500 }, (_, i) => ({ chatId: String(i), data: `message ${i}` })),
    }
    createWorkflow(id, inputChat)
    const output = structuredClone(inputChat)
    output.message[2].data = 'edited'
    output.message.push({ chatId: 'reply', data: 'new' })
    const triggered = { ...output, message: output.message.slice(0, -3), scriptstate: { $score: '1' } }
    for (const [index, result] of [output, triggered].entries()) {
        const key = keys[index]
        repo.updateGenerationWorkflowStep(id, key, {
            status: 'completed', inputChat, metadata: { chat: result },
        })
        const steps = repo.getGenerationWorkflow(id)!.steps!
        expect(steps.filter(step => step.metadata?.chat).map(step => step.metadata.chat)).toEqual([result])
        expect(repo.getGenerationWorkflowInputChat(id)).toEqual(inputChat)
        const sizes = db.prepare(`
            SELECT octet_length(input_chat) AS input, octet_length(metadata) AS checkpoint
            FROM hesperides JOIN zodiac_steps USING (zodiac_id)
            WHERE zodiac_id = ? AND step_key = ?
        `).get(id, key)!
        expect(sizes.checkpoint).toBeLessThan(sizes.input)
    }
    repo.finishGenerationWorkflow(id, 'completed')
    expect(repo.getGenerationWorkflowInputChat(id)).toBeUndefined()
})

it('reads plain JSON and releases it when cancelled before dispatch', () => {
    const id = 'no-job'
    createWorkflow(id)
    db.prepare('UPDATE hesperides SET input_chat = ? WHERE zodiac_id = ?').run(JSON.stringify(chat), id)
    expect(repo.getGenerationWorkflowInputChat(id)).toEqual(chat)
    repo.cancelGenerationWorkflow(id)
    expect(repo.getGenerationWorkflowInputChat(id)).toBeUndefined()
})
