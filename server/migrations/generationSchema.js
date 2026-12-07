import { columnNames, migrateSchema, renameColumn, renameTable, tableExists } from './schema.js';

// Converges every supported release layout (2.0.2, 2.1.7, 2.2.1, 2.3.0); indexes are recreated under new names below.
function convergeReleasedSchema(db) {
    db.exec(`
        DROP VIEW IF EXISTS recoverable_main_jobs;
        DROP INDEX IF EXISTS idx_generation_jobs_chat;
        DROP INDEX IF EXISTS idx_generation_jobs_materialized;
        DROP INDEX IF EXISTS idx_generation_jobs_active_main_room;
        DROP INDEX IF EXISTS idx_generation_workflows_active_room;
        DROP INDEX IF EXISTS idx_generation_workflows_status;
        DROP INDEX IF EXISTS idx_generation_workflow_steps_status;
        DROP INDEX IF EXISTS idx_generation_step_executions_attempt;
        DROP INDEX IF EXISTS idx_generation_step_executions_status;
        DROP INDEX IF EXISTS idx_generation_workflow_executions_status;
    `);
    if (tableExists(db, 'generation_jobs')) {
        const columns = columnNames(db, 'generation_jobs');
        if (!columns.has('response_decoder')) {
            // Pre-decoder journals were replayed with adapter defaults; keep them rebuildable that way.
            db.exec(`
                ALTER TABLE generation_jobs ADD COLUMN response_decoder TEXT;
                UPDATE generation_jobs
                SET response_decoder = json_object(
                    'adapterKind', CASE adapter_kind WHEN 'echo' THEN 'openai-compatible' ELSE adapter_kind END,
                    'stream', json(CASE streaming WHEN 1 THEN 'true' ELSE 'false' END)
                )
                WHERE adapter_kind IN (
                    'echo', 'openai-compatible', 'openai-responses',
                    'anthropic-messages', 'google-gemini', 'amazon-bedrock'
                );
                ALTER TABLE generation_jobs DROP COLUMN streaming;
            `);
        }
        for (const name of ['is_continuation', 'continuation_prefix', 'dispatch_requests_per_minute', 'processed_content']) {
            if (columns.has(name)) db.exec(`ALTER TABLE generation_jobs DROP COLUMN ${name}`);
        }
    }
    renameTable(db, 'generation_jobs', 'kometes');
    renameTable(db, 'generation_workflows', 'zodiacs');
    renameTable(db, 'generation_workflow_steps', 'zodiac_steps');
    renameTable(db, 'generation_workflow_step_executions', 'zodiac_step_executions');
    renameTable(db, 'generation_workflow_executions', 'zodiac_executions');
    renameTable(db, 'workflowChatSnapshots', 'hesperides');
    // Only the schema uses komet/zodiac; the JS layer keeps job/workflow.
    renameColumn(db, 'kometes', 'job_id', 'komet_id');
    renameColumn(db, 'kometes', 'job_type', 'komet_type');
    renameColumn(db, 'kometes', 'workflow_step_key', 'zodiac_step_key');
    for (const table of ['kometes', 'zodiacs', 'zodiac_steps', 'zodiac_step_executions', 'zodiac_executions', 'hesperides']) {
        renameColumn(db, table, 'workflow_id', 'zodiac_id');
    }
}

export function migrateGenerationDatabase(db) {
    migrateSchema(db, [convergeReleasedSchema], 'main', 'Generation schema');
}
