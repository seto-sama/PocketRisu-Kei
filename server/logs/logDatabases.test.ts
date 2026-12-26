import { describe, expect, it } from 'vitest'
import { withIsolatedDatabase } from './restartingScripts'

describe('log database migration', () => {
  it('migrates deployed log files, preserving row ordering and sequence', () => {
    const result = withIsolatedDatabase(
      `
            const fs = require('node:fs');
            const path = require('node:path');
            const base = process.argv[1];
            const save = path.join(process.cwd(), 'save');
            fs.mkdirSync(save, { recursive: true });
            const { openDatabase } = require(path.join(base, '../sqlite.js'));

            const oldSystem = openDatabase(path.join(save, 'logs.db'));
            oldSystem.exec(\`
                CREATE TABLE logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp INTEGER NOT NULL,
                    level TEXT NOT NULL, origin TEXT NOT NULL, message TEXT NOT NULL,
                    description TEXT, source TEXT, count INTEGER NOT NULL DEFAULT 1,
                    platform TEXT, client_id TEXT, user_agent TEXT
                );
            \`);
            const insertLog = oldSystem.prepare(\`
                INSERT INTO logs (id, timestamp, level, origin, message, count)
                VALUES (?, ?, ?, ?, ?, ?)
            \`);
            insertLog.run(7, 100, 'warning', 'server', 'retained legacy log', 2);
            insertLog.run(12, 101, 'info', 'client', 'deleted high row', 1);
            oldSystem.prepare('DELETE FROM logs WHERE id = 12').run();
            insertLog.run(50, 102, 'info', 'client', 'deleted sequence row', 1);
            oldSystem.prepare('DELETE FROM logs WHERE id = 50').run();
            oldSystem.close();

            const oldRequests = openDatabase(path.join(save, 'request-logs.db'));
            oldRequests.exec(\`
                CREATE TABLE request_logs (
                    id TEXT PRIMARY KEY, timestamp INTEGER NOT NULL, date TEXT NOT NULL,
                    url TEXT NOT NULL, body TEXT NOT NULL, header TEXT NOT NULL,
                    response TEXT NOT NULL, success INTEGER NOT NULL, response_type TEXT,
                    chat_id TEXT, status INTEGER, client_id TEXT, platform TEXT
                );
            \`);
            const insertRequest = oldRequests.prepare(\`
                INSERT INTO request_logs (
                    id, timestamp, date, url, body, header, response, success,
                    response_type, chat_id, status, client_id, platform
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            \`);
            insertRequest.run(
                'req-first', 200, 'legacy date', 'https://api.example.test/v1/chat/completions',
                JSON.stringify({ model: 'legacy-model', messages: [] }),
                '{"x-test":"first"}', '{"answer":"first"}', 1, 'json',
                'chat-legacy', 200, 'client-legacy', 'Desktop',
            );
            insertRequest.run(
                'req-second', 200, 'legacy date', 'https://api.example.test/v1/chat/completions',
                JSON.stringify({ model: 'legacy-model', messages: [{ role: 'user', content: 'x' }] }),
                '{"x-test":"second"}', '{"answer":"second"}', 1, 'json',
                'chat-legacy', 200, 'client-legacy', 'Desktop',
            );
            oldRequests.close();

            const oldUsage = openDatabase(path.join(save, 'usage.db'));
            oldUsage.exec(\`
                CREATE TABLE generation_usage (
                    job_id TEXT PRIMARY KEY, timestamp INTEGER NOT NULL, chat_id TEXT,
                    provider TEXT, model TEXT, prompt_tokens INTEGER, completion_tokens INTEGER,
                    total_tokens INTEGER, cached_tokens INTEGER, cache_read_tokens INTEGER,
                    cache_creation_tokens INTEGER, reasoning_tokens INTEGER,
                    service_tier TEXT, gateway_cost REAL, usage_json TEXT NOT NULL
                );
            \`);
            oldUsage.prepare(\`
                INSERT INTO generation_usage (
                    job_id, timestamp, chat_id, provider, model, prompt_tokens,
                    completion_tokens, total_tokens, cached_tokens, cache_read_tokens,
                    cache_creation_tokens, reasoning_tokens, service_tier, gateway_cost, usage_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            \`).run(
                'req-first', 200, 'chat-legacy', 'openai', 'legacy-model',
                10, 20, 30, 2, 3, 4, 5, 'priority', 0.25, '[{"prompt_tokens":10}]',
            );
            oldUsage.close();

            const stores = require(path.join(base, 'logDatabases.js'));
            const logs = require(path.join(base, 'logs.js'));
            const requests = require(path.join(base, 'requestLogs.js'));
            const usage = require(path.join(base, 'usageDb.js'));
            logs.addLog({ timestamp: 300, level: 'info', origin: 'server', message: 'after migration' });
            const databases = stores.requestDb.prepare('PRAGMA database_list').all();
            const mainTables = stores.requestDb.prepare(
                "SELECT name FROM main.sqlite_master WHERE type = 'table' ORDER BY name",
            ).all().map(row => row.name);
            const scriptTables = stores.requestDb.prepare(
                "SELECT name FROM request_script.sqlite_master WHERE type = 'table' ORDER BY name",
            ).all().map(row => row.name);
            const beforeRestart = {
                logRows: logs.queryLogs({ limit: 10 }),
                requestOrder: requests.queryRequestLogs({ limit: 10 }).map(row => row.id),
                request: requests.queryRequestLogById('req-first'),
                usage: usage.listUsage({ start: 0, end: 500 }),
                databases: databases.map(row => ({ name: row.name, file: path.basename(row.file) })),
                mainTables,
                scriptTables,
                files: fs.readdirSync(save),
            };
            stores.requestDb.close();
            stores.systemDb.close();
            process.stdout.write(JSON.stringify({ beforeRestart }));
        `,
      `
            const path = require('node:path');
            const base = process.argv[1];
            const stores = require(path.join(base, 'logDatabases.js'));
            const logs = require(path.join(base, 'logs.js'));
            const requests = require(path.join(base, 'requestLogs.js'));
            const usage = require(path.join(base, 'usageDb.js'));
            const afterRestart = {
                logIds: logs.queryLogs({ limit: 10 }).map(row => row.id),
                requestOrder: requests.queryRequestLogs({ limit: 10 }).map(row => row.id),
                usage: usage.listUsage({ start: 0, end: 500 }),
            };
            usage.clearUsage();
            stores.requestDb.close();
            stores.systemDb.close();
            process.stdout.write(JSON.stringify({ afterRestart }));
        `,
      `
            const path = require('node:path');
            const base = process.argv[1];
            const stores = require(path.join(base, 'logDatabases.js'));
            const afterManualClear = require(path.join(base, 'usageDb.js')).listUsage({ start: 0, end: 500 });
            stores.requestDb.close();
            stores.systemDb.close();
            process.stdout.write(JSON.stringify({ afterManualClear }));
        `,
    )
    expect(result.beforeRestart.logRows.map((row: { id: number }) => row.id)).toEqual([51, 7])
    expect(result.beforeRestart.requestOrder).toEqual(['req-second', 'req-first'])
    expect(result.beforeRestart.request).toMatchObject({
      id: 'req-first',
      body: JSON.stringify({ model: 'legacy-model', messages: [] }),
      header: '{"x-test":"first"}',
      response: '{"answer":"first"}',
      responseDurationMs: null,
      model: 'legacy-model',
      payloadAvailable: true,
    })
    expect(result.beforeRestart.usage).toEqual([
      {
        jobId: 'req-first',
        timestamp: 200,
        chatId: 'chat-legacy',
        provider: 'openai',
        model: 'legacy-model',
        promptTokens: 10,
        completionTokens: 20,
        totalTokens: 30,
        cachedTokens: 2,
        cacheReadTokens: 3,
        cacheCreationTokens: 4,
        reasoningTokens: 5,
        serviceTier: 'priority',
        gatewayCost: 0.25,
      },
    ])
    expect(result.beforeRestart.databases).toEqual([
      { name: 'main', file: 'request-metadata.db' },
      { name: 'request_script', file: 'request-script.db' },
    ])
    expect(result.beforeRestart.mainTables).toEqual(['requests', 'thought_signatures', 'usage'])
    expect(result.beforeRestart.scriptTables).toEqual(['request_payloads'])
    for (const source of ['logs.db', 'request-logs.db', 'usage.db']) {
      expect(result.beforeRestart.files).not.toContain(source)
    }
    expect(result.afterRestart).toMatchObject({
      logIds: [51, 7],
      requestOrder: ['req-second', 'req-first'],
      usage: result.beforeRestart.usage,
    })
    expect(result.afterManualClear).toEqual([])
  })

  it('renames a version-1 split layout and its usage column in place, keeping rows', () => {
    const result = withIsolatedDatabase(`
            const fs = require('node:fs');
            const path = require('node:path');
            const base = process.argv[1];
            const save = path.join(process.cwd(), 'save');
            fs.mkdirSync(save, { recursive: true });
            const { openDatabase } = require(path.join(base, '../sqlite.js'));
            const legacy = openDatabase(path.join(save, 'request-metadata.db'));
            legacy.prepare('ATTACH DATABASE ? AS request_script').run(path.join(save, 'request-script.db'));
            legacy.exec(\`
                CREATE TABLE metadata (
                    id TEXT PRIMARY KEY, timestamp INTEGER NOT NULL, date TEXT NOT NULL, url TEXT NOT NULL,
                    success INTEGER NOT NULL, response_type TEXT, chat_id TEXT, status INTEGER,
                    client_id TEXT, platform TEXT, duration_ms INTEGER, model TEXT
                );
                CREATE INDEX idx_metadata_timestamp ON metadata(timestamp DESC);
                CREATE TABLE usage (
                    job_id TEXT PRIMARY KEY, timestamp INTEGER NOT NULL, chat_id TEXT, provider TEXT, model TEXT,
                    prompt_tokens INTEGER, completion_tokens INTEGER, total_tokens INTEGER, cached_tokens INTEGER,
                    cache_read_tokens INTEGER, cache_creation_tokens INTEGER, reasoning_tokens INTEGER,
                    service_tier TEXT, gateway_cost REAL, usage_json TEXT NOT NULL DEFAULT '[]'
                );
                INSERT INTO usage (job_id, timestamp, prompt_tokens) VALUES ('job-kept', 1, 7);
                CREATE TABLE request_script.script (
                    id TEXT PRIMARY KEY, timestamp INTEGER NOT NULL,
                    body TEXT NOT NULL, header TEXT NOT NULL, response TEXT NOT NULL
                );
                INSERT INTO metadata (id, timestamp, date, url, success) VALUES ('kept', 1, 'd', 'https://x.test', 1);
                INSERT INTO request_script.script VALUES ('kept', 1, '{}', '{}', '{}');
                PRAGMA user_version = 1;
                PRAGMA request_script.user_version = 1;
            \`);
            legacy.close();

            const stores = require(path.join(base, 'logDatabases.js'));
            const requests = require(path.join(base, 'requestLogs.js'));
            const usage = require(path.join(base, 'usageDb.js'));
            const names = schema => stores.requestDb.prepare(
                \`SELECT name FROM \${schema}.sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name\`,
            ).all().map(row => row.name);
            const result = {
                main: names('main'),
                script: names('request_script'),
                request: requests.queryRequestLogById('kept'),
                usage: usage.listUsage({ start: 0, end: 10 }),
            };
            stores.requestDb.close();
            stores.systemDb.close();
            process.stdout.write(JSON.stringify(result));
        `)
    expect(result.main.filter((name: string) => name.includes('metadata'))).toEqual([])
    expect(result.main).toContain('idx_requests_timestamp')
    expect(result.script).toEqual(['idx_request_payloads_timestamp', 'request_payloads'])
    expect(result.request).toMatchObject({ id: 'kept', payloadAvailable: true })
    expect(result.usage).toMatchObject([{ jobId: 'job-kept', promptTokens: 7 }])
  })

  it.each(['split', 'legacy'])('counts recorded Gemini thinking once in a %s layout', layout => {
    const read = `
            const path = require('node:path');
            const base = process.argv[1];
            const stores = require(path.join(base, 'logDatabases.js'));
            const rows = require(path.join(base, 'usageDb.js')).listUsage({ start: 0, end: 10 });
            const counts = Object.fromEntries(rows.map(row => [row.jobId, [row.completionTokens, row.reasoningTokens]]));
    `
    const close = 'stores.requestDb.close(); stores.systemDb.close();'
    const result = withIsolatedDatabase(
      `
            const fs = require('node:fs');
            const path = require('node:path');
            const base = process.argv[1];
            const save = path.join(process.cwd(), 'save');
            fs.mkdirSync(save, { recursive: true });
            const { openDatabase } = require(path.join(base, '../sqlite.js'));
            const split = ${layout === 'split'};
            const table = split ? 'usage' : 'generation_usage';
            const old = openDatabase(path.join(save, split ? 'request-metadata.db' : 'usage.db'));
            old.exec(\`
                CREATE TABLE \${table} (
                    \${split ? 'komet_id' : 'job_id'} TEXT PRIMARY KEY, timestamp INTEGER NOT NULL, chat_id TEXT,
                    provider TEXT, model TEXT, prompt_tokens INTEGER, completion_tokens INTEGER,
                    total_tokens INTEGER, cached_tokens INTEGER, cache_read_tokens INTEGER,
                    cache_creation_tokens INTEGER, reasoning_tokens INTEGER,
                    service_tier TEXT, gateway_cost REAL, usage_json TEXT NOT NULL DEFAULT '[]'
                );
                PRAGMA user_version = \${split ? 2 : 0};
            \`);
            const insert = old.prepare(\`INSERT INTO \${table} VALUES (?, 1, NULL, NULL, NULL, 100, ?, 160, NULL, NULL, NULL, ?, NULL, NULL, ?)\`);
            insert.run('gemini', 10, null, JSON.stringify([
                { promptTokenCount: 100, thoughtsTokenCount: 40 },
                { promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 50, totalTokenCount: 160 },
            ]));
            insert.run('other', 60, 20, '[{"completion_tokens":60}]');
            old.close();
            process.stdout.write('{}');
        `,
      `${read}
            stores.requestDb.exec("UPDATE usage SET completion_tokens = 1 WHERE komet_id = 'gemini'");
            ${close}
            process.stdout.write(JSON.stringify({ migrated: counts }));
        `,
      `${read} ${close} process.stdout.write(JSON.stringify({ restarted: counts }));`,
    )
    expect(result.migrated).toEqual({ gemini: [60, 50], other: [60, 20] })
    expect(result.restarted.gemini).toEqual([1, 50])
  })
})
