// A temporary cwd isolates save data while the server loads code via __dirname.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const SERVER_SCRIPT = path.join(PROJECT_ROOT, 'server', 'server.js')

const TEST_PASSWORD = 'compat-test-pass'

export interface ServerHandle {
  port: number
  password: string
  cwd: string
  cleanup: () => Promise<void>
}

async function getFreePort(): Promise<number> {
  const { createServer } = await import('node:net')
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.listen(0, () => {
      const addr = srv.address()
      if (addr && typeof addr === 'object') {
        const port = addr.port
        srv.close(() => resolve(port))
      } else {
        srv.close(() => reject(new Error('Unable to determine port')))
      }
    })
    srv.on('error', reject)
  })
}

export interface SpawnServerOptions {
  args?: string[]
  env?: Record<string, string>
  // Runs before startup to exercise save-directory migration.
  seedSave?: (saveDir: string) => Promise<void>
}

export async function spawnServer(opts: SpawnServerOptions = {}): Promise<ServerHandle> {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'risu-compat-'))
  await mkdir(path.join(tempDir, 'save'), { recursive: true })
  await mkdir(path.join(tempDir, 'backups'), { recursive: true })
  await writeFile(path.join(tempDir, 'save', '__password'), TEST_PASSWORD, 'utf-8')
  if (opts.seedSave) await opts.seedSave(path.join(tempDir, 'save'))

  const port = await getFreePort()

  const child: ChildProcess = spawn(process.execPath, [SERVER_SCRIPT, ...(opts.args ?? [])], {
    cwd: tempDir,
    env: { ...process.env, PORT: String(port), NODE_ENV: 'test', ...opts.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let stderrBuf = ''
  child.stderr?.on('data', (chunk: Buffer) => {
    stderrBuf += chunk.toString()
  })

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Server did not start within 10 s.\nstderr: ${stderrBuf}`))
    }, 10_000)

    child.stdout?.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('[Server]') && chunk.toString().includes('server is running')) {
        clearTimeout(timeout)
        resolve()
      }
    })

    child.on('error', err => {
      clearTimeout(timeout)
      reject(err)
    })
    child.on('exit', code => {
      clearTimeout(timeout)
      reject(new Error(`Server exited early with code ${code}.\nstderr: ${stderrBuf}`))
    })
  })

  let exited = child.exitCode !== null
  child.on('exit', () => {
    exited = true
  })

  const cleanup = async () => {
    if (!exited) {
      child.kill('SIGTERM')
      await new Promise<void>(resolve => {
        const timeout = setTimeout(() => {
          if (!exited) child.kill('SIGKILL')
          resolve()
        }, 3000)
        child.on('exit', () => {
          clearTimeout(timeout)
          resolve()
        })
      })
    }
    await rm(tempDir, { recursive: true, force: true })
  }

  return { port, password: TEST_PASSWORD, cwd: tempDir, cleanup }
}
