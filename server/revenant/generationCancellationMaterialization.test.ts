import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { workingSaveDirArgs } from '../childScripts'

describe('server-owned cancellation materialization', () => {
    it('keeps the input chat until the cancelled model job is materialized', () => {
        const workingDirectory = mkdtempSync(resolve(tmpdir(), 'pocketrisu-cancel-materialize-'))
        const databaseModule = resolve('server/revenant/generationDb.js')
        const script = String.raw`
            const db = require(process.argv[1]);
            db.createGenerationWorkflow({
                workflowId: 'workflow-1', characterId: 'character-1', roomId: 'room-1',
                context: {
                    schemaVersion: 1, kind: 'chat-generation',
                    inputCommit: { chat: { id: 'room-1', message: [] } },
                },
                plan: [{ key: 'model.main', kind: 'model.main', recoveryPolicy: 'replay_output', status: 'pending', order: 0 }],
            });
            db.createGenerationJob({
                jobId: 'model-job', chatId: 'message-1', jobType: 'model',
                characterId: 'character-1', roomId: 'room-1', workflowId: 'workflow-1',
                workflowStepKey: 'model.main', stepExecutionId: 'execution-1',
            });
            db.createGenerationJob({
                jobId: 'aux-job', chatId: 'aux-1', jobType: 'otherAx',
                characterId: 'character-1', roomId: 'room-1', workflowId: 'workflow-1',
                workflowStepKey: 'model.main', stepExecutionId: 'execution-2',
            });
            db.cancelGenerationWorkflow('workflow-1', 'cancelled');
            const model = db.getGenerationJob('model-job', false);
            const input = db.getGenerationWorkflowInputChat('workflow-1');
            db.markGenerationMaterialized('model-job');
            process.stdout.write(JSON.stringify({
                model, input,
                released: db.getGenerationWorkflowInputChat('workflow-1') === undefined,
                auxiliary: db.getGenerationJob('aux-job', false),
            }));
        `
        try {
            const result = JSON.parse(execFileSync(
                process.execPath,
                [...workingSaveDirArgs, '-e', script, databaseModule],
                { cwd: workingDirectory, encoding: 'utf8' },
            ))
            expect(result.input?.id).toBe('room-1')
            expect(result.released).toBe(true)
            expect(result.model.status).toBe('cancelled')
            expect(result.model.materializedAt).toBeNull()
            expect(result.auxiliary.materializedAt).toBeTypeOf('number')
        }
        finally {
            rmSync(workingDirectory, { recursive: true, force: true })
        }
    })
})
