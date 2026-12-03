import { columnNames, migrateSchema, openDatabase, renameColumn, renameTable, tableExists } from '../../sqlite.js';
import path from 'node:path';
import fs from 'node:fs';
import { recoverInterruptedGenerationWork } from './restart.js';

const saveDir = path.join(process.cwd(), 'save');
if (!fs.existsSync(saveDir)) {
    fs.mkdirSync(saveDir, { recursive: true });
}

const revenantDir = path.join(saveDir, 'revenant');
fs.mkdirSync(revenantDir, { recursive: true });
const dbPath = path.join(revenantDir, 'revenant.db');
const db = openDatabase(dbPath);

db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA journal_size_limit = 67108864');

const LEGACY_JOB_COLUMNS = [
    ['job_type', "TEXT NOT NULL DEFAULT 'model'"],
    ['generation_info', 'TEXT'],
    ['prompt_info', 'TEXT'],
    ['reroll_snapshot', 'TEXT'],
    ['operation_context', 'TEXT'],
];

// Converges every released layout (2.0.2 onward); indexes are recreated under new names below.
function convergeReleasedSchema(db) {
    db.exec(`
        DROP VIEW IF EXISTS recoverable_main_jobs;
        DROP INDEX IF EXISTS idx_generation_jobs_pending;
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
        for (const [name, type] of LEGACY_JOB_COLUMNS) {
            if (!columns.has(name)) db.exec(`ALTER TABLE generation_jobs ADD COLUMN ${name} ${type}`);
        }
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

// The view is rebuilt below so it never blocks a schema change.
db.exec('DROP VIEW IF EXISTS phaesphoros');
migrateSchema(db, [convergeReleasedSchema]);

db.exec(`
    -- one model generation job and its replay journal
    CREATE TABLE IF NOT EXISTS kometes (
        komet_id TEXT PRIMARY KEY,
        chat_id TEXT,
        komet_type TEXT NOT NULL DEFAULT 'model',
        character_id TEXT,
        room_id TEXT,
        generation_info TEXT,
        prompt_info TEXT,
        reroll_snapshot TEXT,
        operation_context TEXT,
        zodiac_id TEXT,
        zodiac_step_key TEXT,
        step_execution_id TEXT,
        adapter_kind TEXT,
        response_decoder TEXT,
        dispatch_group TEXT,
        dispatch_max_concurrent INTEGER,
        dispatched_at INTEGER,
        request_spec BLOB,
        status TEXT NOT NULL,
        response_status INTEGER,
        response_headers TEXT,
        raw_bytes INTEGER NOT NULL DEFAULT 0,
        normalized_projection TEXT,
        projection_error TEXT,
        projected_at INTEGER,
        finish_reason TEXT,
        error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER,
        materialized_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_kometes_chat
        ON kometes(chat_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_kometes_materialized
        ON kometes(materialized_at, updated_at DESC);
    -- multi-step generation workflow (zodiac_* tables hang off it)
    CREATE TABLE IF NOT EXISTS zodiacs (
        zodiac_id TEXT PRIMARY KEY,
        character_id TEXT NOT NULL,
        room_id TEXT NOT NULL,
        plan_version INTEGER NOT NULL DEFAULT 1,
        context TEXT,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_zodiacs_active_room
        ON zodiacs(character_id, room_id)
        WHERE status = 'active';
    CREATE INDEX IF NOT EXISTS idx_zodiacs_status
        ON zodiacs(status, updated_at DESC);
    -- input chat captured when a workflow starts
    CREATE TABLE IF NOT EXISTS hesperides (
        zodiac_id TEXT PRIMARY KEY,
        input_chat TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS zodiac_steps (
        zodiac_id TEXT NOT NULL,
        step_key TEXT NOT NULL,
        step_order INTEGER NOT NULL,
        kind TEXT NOT NULL,
        recovery_policy TEXT NOT NULL,
        status TEXT NOT NULL,
        metadata TEXT,
        started_at INTEGER,
        completed_at INTEGER,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (zodiac_id, step_key)
    );
    CREATE INDEX IF NOT EXISTS idx_zodiac_steps_status
        ON zodiac_steps(zodiac_id, status, step_order);
    CREATE TABLE IF NOT EXISTS zodiac_step_executions (
        execution_id TEXT PRIMARY KEY,
        zodiac_id TEXT NOT NULL,
        step_key TEXT NOT NULL,
        attempt INTEGER NOT NULL,
        status TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_zodiac_step_executions_attempt
        ON zodiac_step_executions(zodiac_id, step_key, attempt);
    CREATE INDEX IF NOT EXISTS idx_zodiac_step_executions_status
        ON zodiac_step_executions(zodiac_id, status, updated_at DESC);
    CREATE TABLE IF NOT EXISTS zodiac_executions (
        zodiac_id TEXT PRIMARY KEY,
        execution_kind TEXT NOT NULL,
        status TEXT NOT NULL,
        recipe TEXT NOT NULL,
        result TEXT,
        error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_zodiac_executions_status
        ON zodiac_executions(status, updated_at ASC);
`);
// Release process-local claims but keep durable queues, snapshots and journals to resume.
const restartAt = Date.now();
recoverInterruptedGenerationWork(db, restartAt);
db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_kometes_active_main_room
    ON kometes(character_id, room_id)
    WHERE komet_type = 'model'
      AND character_id IS NOT NULL
      AND room_id IS NOT NULL
      AND status IN ('queued', 'generating')
`);

db.exec(`
    -- main-chat jobs whose output can still be restored into the chat
    CREATE VIEW phaesphoros AS
    SELECT * FROM kometes
    WHERE
        chat_id IS NOT NULL
        AND komet_type = 'model'
        AND status IN ('queued', 'generating', 'generated', 'cancelled', 'interrupted', 'failed_partial', 'failed')
        AND (
          status IN ('queued', 'generating')
          OR length(normalized_projection) > 0
          OR (
              raw_bytes > 0
              AND response_status >= 200
              AND response_status < 300
          )
        )
        AND materialized_at IS NULL
`);

export { db };
