import { randomUUID } from 'node:crypto'

export interface RisuClient {
  token: string
  /** Page-scoped id used by the server to suppress sync self-echoes. */
  clientId: string
  exportBackup: () => Promise<Buffer>
  importBackup: (
    data: Buffer,
  ) => Promise<{ ok: boolean; assetsRestored?: number; coldStorageFailed?: number; error?: string }>
  fetch: (path: string, init?: RequestInit) => Promise<Response>
}

export async function createClient(port: number, password: string): Promise<RisuClient> {
  const base = `http://127.0.0.1:${port}`
  const clientId = randomUUID()
  const loginRes = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password }),
  })
  if (!loginRes.ok) {
    const body = await loginRes.text()
    throw new Error(`Login failed (${loginRes.status}): ${body}`)
  }
  const { token } = (await loginRes.json()) as { status: string; token: string }
  if (!token) throw new Error('Login succeeded but no token returned')
  const authFetch = (urlPath: string, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers)
    headers.set('risu-auth', token)
    if (!headers.has('x-sync-client-id') && !headers.has('x-session-id')) headers.set('x-sync-client-id', clientId)
    return fetch(`${base}${urlPath}`, { ...init, headers })
  }
  const exportBackup = async (): Promise<Buffer> => {
    const res = await authFetch('/api/backup/export')
    if (!res.ok) throw new Error(`Export failed (${res.status}): ${await res.text()}`)
    return Buffer.from(await res.arrayBuffer())
  }
  const importBackup = async (data: Buffer) => {
    const prepRes = await authFetch('/api/backup/import/prepare', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ size: data.byteLength }),
    })
    if (!prepRes.ok) {
      const body = (await prepRes.json().catch(() => ({}))) as Record<string, unknown>
      throw new Error(`Import prepare failed (${prepRes.status}): ${JSON.stringify(body)}`)
    }

    // x-risu-backup bypasses express.raw() so the import handler can stream the request.
    const impRes = await authFetch('/api/backup/import', {
      method: 'POST',
      headers: { 'content-type': 'application/x-risu-backup' },
      body: new Uint8Array(data),
    })
    return (await impRes.json()) as {
      ok: boolean
      assetsRestored?: number
      coldStorageFailed?: number
      error?: string
    }
  }
  return { token, clientId, exportBackup, importBackup, fetch: authFetch }
}
