import { expect, it } from 'vitest'
import { installBackupStateRoutes } from './backupState.js'
import { createBackupSettings } from '../backupSettings.js'
import { captureRoutes } from '../testSupport/captureRoutes'

class CapturedResponse {
  chunks: string[] = []
  jsonValue: unknown
  ended = false
  onWrite?: () => void
  get writableEnded() {
    return this.ended
  }
  write(chunk: string | Buffer) {
    this.chunks.push(String(chunk))
    this.onWrite?.()
    return true
  }
  end(chunk?: string | Buffer) {
    if (chunk !== undefined) this.chunks.push(String(chunk))
    this.ended = true
    return this
  }
  json(value: unknown) {
    this.jsonValue = JSON.parse(JSON.stringify(value))
    this.ended = true
    return this
  }
  setHeader() {
    return this
  }
  flushHeaders() {
    return this
  }
  records() {
    return this.chunks
      .join('')
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line))
  }
}

function request(accept = 'application/x-ndjson', query: Record<string, string> = {}) {
  return { headers: { accept }, query }
}

it('reads backup policy even when snapshot usage is unavailable', () => {
  const backupSettings = createBackupSettings({
    kvGet: () => undefined,
    snapshots: {
      limitSettings() {
        throw new Error('Snapshot usage unavailable')
      },
    },
    backupLocation: { backupState: { backupsDir: '' }, DEFAULT_BACKUPS_DIR: '' },
  })
  const route = captureRoutes(app => installBackupStateRoutes(app, { backupSettings }))
  const response = new CapturedResponse()
  route('GET', '/api/backup/settings')(request('application/json', { scope: 'policy' }), response)
  expect(response.jsonValue).toEqual({
    bootReminder: false,
    schedule: { enabled: false, serverDays: 0, snapshotDays: 0 },
  })
})
