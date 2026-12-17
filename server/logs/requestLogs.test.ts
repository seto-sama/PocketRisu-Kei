import { describe, expect, it } from 'vitest'
import { withIsolatedDatabase } from './restartingScripts'

const closeDatabasesHelper = `
    const closeDatabases = () => {
        const databases = require(path.join(base, 'logDatabases.js'));
        databases.requestDb.close();
        databases.systemDb.close();
        require(path.join(base, '../db.js')).db.close();
    };
`

describe('request log persistence', () => {
  it('preserves payloads, tied timestamp ordering and pagination on reopen', () => {
    const result = withIsolatedDatabase(
      `
            const path = require('node:path');
            const base = process.argv[1];
            const store = require(path.join(base, 'requestLogs.js'));
            for (const entry of [
                { id: 'tie-first', timestamp: 100, response: 'first raw response' },
                { id: 'tie-second', timestamp: 100, response: 'second raw response' },
                { id: 'older', timestamp: 99, response: 'older raw response' },
            ]) {
                store.addRequestLog({
                    ...entry, date: 'test date', url: 'https://example.test/request',
                    body: 'request body ☃', header: '{"x-test":"preserved"}',
                    success: true, responseType: 'json', chatId: 'response', status: 200,
                    clientId: 'client', platform: 'Desktop',
                });
            }

            ${closeDatabasesHelper}
            const beforeReopen = {
                count: store.countRequestLogs(),
                order: store.queryRequestLogs({ limit: 3 }).map(log => log.id),
                firstPage: store.queryRequestLogs({ limit: 1 }).map(log => log.id),
                afterTieSecond: store.queryRequestLogs({ limit: 1, beforeId: 'tie-second' }).map(log => log.id),
                afterTieFirst: store.queryRequestLogs({ limit: 1, beforeId: 'tie-first' }).map(log => log.id),
                detail: store.queryRequestLogById('tie-first'),
            };
            closeDatabases();
            process.stdout.write(JSON.stringify({ beforeReopen }));
        `,
      `
            const path = require('node:path');
            const base = process.argv[1];
            ${closeDatabasesHelper}
            const reopened = require(path.join(base, 'requestLogs.js'));
            const afterReopen = {
                count: reopened.countRequestLogs(),
                order: reopened.queryRequestLogs({ limit: 3 }).map(log => log.id),
                detail: reopened.queryRequestLogById('tie-first'),
            };
            closeDatabases();
            process.stdout.write(JSON.stringify({ afterReopen }));
        `,
    )
    expect(result.beforeReopen).toMatchObject({
      count: 3,
      order: ['tie-second', 'tie-first', 'older'],
      firstPage: ['tie-second'],
      afterTieSecond: ['tie-first'],
      afterTieFirst: ['older'],
      detail: {
        id: 'tie-first',
        timestamp: 100,
        date: 'test date',
        url: 'https://example.test/request',
        body: 'request body ☃',
        header: '{"x-test":"preserved"}',
        response: 'first raw response',
        success: true,
        responseType: 'json',
        chatId: 'response',
        status: 200,
        clientId: 'client',
        platform: 'Desktop',
        responseDurationMs: null,
        payloadAvailable: true,
      },
    })
    expect(result.afterReopen).toEqual({
      count: 3,
      order: ['tie-second', 'tie-first', 'older'],
      detail: result.beforeReopen.detail,
    })
  })

  it('searches request, usage and system logs before paging with Unicode case folding', () => {
    const result = withIsolatedDatabase(`
            const path = require('node:path');
            const base = process.argv[1];
            const store = require(path.join(base, 'requestLogs.js'));
            const usage = require(path.join(base, 'usageDb.js'));
            const logs = require(path.join(base, 'logs.js'));
            for (const [id, timestamp, url, chatId] of [['a', 3, 'https://ÉCOLE.test', 'chat-1'], ['b', 2, 'https://other.test', 'chat-2'], ['c', 1, 'https://école.test/2', 'chat-2']]) {
                store.addRequestLog({ id, timestamp, date: 'd', url, chatId, body: '', header: '', response: '', success: true });
            }
            usage.recordReportedUsage({ jobId: 'b', timestamp: 2, provider: 'École Provider', usage: { prompt_tokens: 1 } });
            usage.recordReportedUsage({ jobId: 'other', timestamp: 2, provider: 'none', usage: { prompt_tokens: 1 } });
            logs.addLogBatch([{ timestamp: 1, level: 'info', origin: 'client', message: 'ÉCOLE log' }, { timestamp: 2, level: 'info', origin: 'client', message: 'plain' }]);
            ${closeDatabasesHelper}
            const output = {
                requests: store.queryRequestLogs({ search: ' école ', limit: 2 }).map(log => log.id),
                nextRequests: store.queryRequestLogs({ search: 'école', limit: 2, beforeId: 'b' }).map(log => log.id),
                requestCount: store.countRequestLogs({ search: 'école' }),
                chatRequests: store.queryRequestLogs({ search: 'école', chatId: 'chat-2' }).map(log => log.id),
                chatCount: store.countRequestLogs({ chatId: 'chat-2' }),
                usage: usage.listUsage({ search: 'école' }).map(row => row.jobId),
                usageCount: usage.countUsage({ search: 'école' }),
                logs: logs.queryLogs({ search: 'école' }).map(row => row.message),
                logCount: logs.countLogs({ search: 'école' }),
            };
            closeDatabases();
            process.stdout.write(JSON.stringify(output));
        `)
    expect(result).toEqual({
      requests: ['a', 'b'],
      nextRequests: ['c'],
      requestCount: 3,
      chatRequests: ['b', 'c'],
      chatCount: 2,
      usage: ['b'],
      usageCount: 1,
      logs: ['ÉCOLE log'],
      logCount: 1,
    })
  })

  it('persists an editable quota and trims only raw scripts when lowered', () => {
    const loadStores = `
            const path = require('node:path');
            const fs = require('node:fs');
            const base = process.argv[1];
            const mib = 1024 * 1024;
            ${closeDatabasesHelper}
            const logs = require(path.join(base, 'requestLogs.js'));
            const contexts = require(path.join(base, 'providerContexts.js'));
            const databases = require(path.join(base, 'logDatabases.js'));
            const scriptPath = databases.requestDb.prepare('PRAGMA database_list').all()
                .find(entry => entry.name === 'request_script').file;
        `
    const result = withIsolatedDatabase(
      `
            ${loadStores}
            const makeLog = (id, timestamp) => ({
                id, timestamp, date: 'quota test', url: 'https://example.test/quota',
                body: 'x'.repeat(900 * 1024), header: '', response: '', success: true,
            });

            databases.requestDb.exec('PRAGMA wal_autocheckpoint = 0');
            logs.setRequestLogMaxBytes(2 * mib);
            const twoMiB = logs.getRequestLogStorage();
            contexts.recordProviderContext({
                responseId: 'signature-kept', jobId: 'job-1', adapterKind: 'google-gemini',
                model: 'gemini', context: { signature: 'opaque' }, createdAt: 10,
            });
            for (let index = 1; index <= 3; index++) {
                logs.addRequestLog(makeLog('quota-' + index, index));
            }
            const walPath = scriptPath + '-wal';
            const twoMiBState = {
                storage: logs.getRequestLogStorage(),
                count: logs.countRequestLogs(),
                payloads: [1, 2, 3].map(index => logs.queryRequestLogById('quota-' + index).payloadAvailable),
                signature: contexts.queryProviderContexts(['signature-kept'], 'google-gemini', 'gemini'),
                walBytes: fs.existsSync(walPath) ? fs.statSync(walPath).size : 0,
            };

            logs.setRequestLogMaxBytes(4 * mib);
            const fourMiB = logs.getRequestLogStorage();
            logs.addRequestLog(makeLog('quota-4', 4));
            closeDatabases();
            process.stdout.write(JSON.stringify({ twoMiB, twoMiBState, fourMiB }));
        `,
      `
            ${loadStores}
            const afterRestart = {
                storage: logs.getRequestLogStorage(),
                payloadAvailable: logs.queryRequestLogById('quota-4').payloadAvailable,
                count: logs.countRequestLogs(),
            };
            logs.setRequestLogMaxBytes(mib);
            const oneMiB = logs.getRequestLogStorage();
            const afterLowering = {
                storage: logs.getRequestLogStorage(),
                count: logs.countRequestLogs(),
                metadataIds: ['quota-1', 'quota-2', 'quota-3', 'quota-4'].filter(id =>
                    logs.queryRequestLogMetadataById(id)?.id === id),
                payloads: [1, 2, 3, 4].map(index => logs.queryRequestLogById('quota-' + index).payloadAvailable),
                signature: contexts.queryProviderContexts(['signature-kept'], 'google-gemini', 'gemini'),
            };
            databases.requestDb.exec('PRAGMA request_script.wal_checkpoint(TRUNCATE)');
            const activeDatabaseBytes = fs.statSync(scriptPath).size;
            closeDatabases();
            process.stdout.write(JSON.stringify({ afterRestart, oneMiB, afterLowering, activeDatabaseBytes }));
        `,
    )
    const mebibyte = 1024 * 1024
    expect(result.twoMiB.maxBytes).toBe(2 * mebibyte)
    expect(result.twoMiBState).toMatchObject({
      count: 3,
      payloads: [false, true, true],
      signature: [
        {
          responseId: 'signature-kept',
          adapterKind: 'google-gemini',
          model: 'gemini',
          turns: [{ signature: 'opaque' }],
        },
      ],
    })
    expect(result.twoMiBState.storage).toMatchObject({ maxBytes: 2 * mebibyte })
    expect(result.twoMiBState.storage.currentBytes).toBeLessThanOrEqual(2 * mebibyte)
    expect(result.twoMiBState.walBytes).toBeGreaterThan(2 * mebibyte)
    expect(result.fourMiB.maxBytes).toBe(4 * mebibyte)
    expect(result.afterRestart).toMatchObject({
      storage: { maxBytes: 4 * mebibyte },
      payloadAvailable: true,
      count: 4,
    })
    expect(result.oneMiB.maxBytes).toBe(mebibyte)
    expect(result.afterLowering).toMatchObject({
      storage: { maxBytes: mebibyte },
      count: 4,
      metadataIds: ['quota-1', 'quota-2', 'quota-3', 'quota-4'],
      payloads: [false, false, false, true],
      signature: [
        {
          responseId: 'signature-kept',
          adapterKind: 'google-gemini',
          model: 'gemini',
          turns: [{ signature: 'opaque' }],
        },
      ],
    })
    expect(result.afterLowering.storage.currentBytes).toBeLessThanOrEqual(mebibyte)
    expect(result.activeDatabaseBytes).toBeLessThanOrEqual(mebibyte)
  })
})
