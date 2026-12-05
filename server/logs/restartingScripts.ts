import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { workingSaveDirArgs } from '../childScripts'

// Each script runs in its own process on the same save directory, like a server restart.
// Scripts receive this directory as process.argv[1].
export function runRestartingScripts(...scripts: string[]): string[] {
    const workingDirectory = mkdtempSync(join(tmpdir(), 'risu-log-databases-'))
    try {
        return scripts.map(script => execFileSync(process.execPath, [...workingSaveDirArgs, '-e', script, import.meta.dirname], {
            cwd: workingDirectory,
            encoding: 'utf8',
        }))
    } finally {
        rmSync(workingDirectory, { recursive: true, force: true })
    }
}

export function withIsolatedDatabase(...scripts: string[]) {
    return Object.assign({}, ...runRestartingScripts(...scripts).map(output => JSON.parse(output)))
}
