import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { openDatabase } from '../../sqlite.js'
import { workingSaveDirArgs } from '../../childScripts'

const persistenceDirectory = import.meta.dirname

it('upgrades a released journal: backfills decoders, drops retired columns, renames tables', () => {
  const directory = mkdtempSync(resolve(tmpdir(), 'pocketrisu-revenant-migration-'))
  try {
    mkdirSync(resolve(directory, 'save/revenant'), { recursive: true })
    const legacy = openDatabase(resolve(directory, 'save/revenant/revenant.db'))
    legacy.exec(`
            CREATE TABLE generation_jobs (
                job_id TEXT PRIMARY KEY, chat_id TEXT, job_type TEXT NOT NULL DEFAULT 'model',
                character_id TEXT, room_id TEXT, workflow_id TEXT, workflow_step_key TEXT,
                step_execution_id TEXT, adapter_kind TEXT, streaming INTEGER NOT NULL DEFAULT 0,
                is_continuation INTEGER NOT NULL DEFAULT 0, continuation_prefix TEXT,
                generation_info TEXT, prompt_info TEXT, reroll_snapshot TEXT, operation_context TEXT,
                dispatch_group TEXT, dispatch_max_concurrent INTEGER, dispatch_requests_per_minute INTEGER,
                dispatched_at INTEGER, request_spec TEXT, status TEXT NOT NULL, response_status INTEGER, response_headers TEXT,
                raw_bytes INTEGER NOT NULL DEFAULT 0, normalized_projection TEXT, projection_error TEXT,
                projected_at INTEGER, finish_reason TEXT, error TEXT, created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL, completed_at INTEGER, materialized_at INTEGER
            );
            INSERT INTO generation_jobs (job_id, adapter_kind, streaming, status, created_at, updated_at) VALUES
                ('stream', 'anthropic-messages', 1, 'generated', 1, 1),
                ('echo', 'echo', 0, 'generated', 1, 1),
                ('plugin', 'plugin', 1, 'generated', 1, 1);
        `)
    legacy.close()

    const rows = JSON.parse(
      execFileSync(
        process.execPath,
        [
          ...workingSaveDirArgs,
          '-e',
          `
            const { db } = require(require('node:path').join(process.argv[1], 'connection.js'));
            const columns = db.prepare('PRAGMA table_info(kometes)').all().map(column => column.name);
            const rows = db.prepare('SELECT komet_id, response_decoder FROM kometes ORDER BY komet_id').all();
            db.close();
            process.stdout.write(JSON.stringify({ columns, rows }));
        `,
          persistenceDirectory,
        ],
        { cwd: directory, encoding: 'utf8' },
      ),
    )

    expect(rows.columns).not.toContain('streaming')
    expect(rows.columns).not.toContain('is_continuation')
    expect(rows.columns).not.toContain('dispatch_requests_per_minute')
    expect(
      rows.rows.map((row: { komet_id: string; response_decoder: string | null }) => [
        row.komet_id,
        row.response_decoder && JSON.parse(row.response_decoder),
      ]),
    ).toEqual([
      ['echo', { adapterKind: 'openai-compatible', stream: false }],
      ['plugin', null],
      ['stream', { adapterKind: 'anthropic-messages', stream: true }],
    ])
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
