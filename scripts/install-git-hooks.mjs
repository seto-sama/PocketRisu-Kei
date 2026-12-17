import { execFileSync } from 'node:child_process'
import { accessSync, constants, existsSync, readdirSync } from 'node:fs'
import path from 'node:path'

const git = args => execFileSync('git', args, { encoding: 'utf8' }).trim()
const configured = git(['config', '--get', '--default', '', 'core.hooksPath'])
if (configured && configured !== '.githooks') {
  throw new Error('An existing core.hooksPath is configured. Integrate the privacy hooks there before changing it.')
}
if (!configured) {
  const directory = git(['rev-parse', '--git-path', 'hooks'])
  const active =
    existsSync(directory) &&
    readdirSync(directory).some(name => {
      if (name.endsWith('.sample')) return false
      try {
        accessSync(path.join(directory, name), constants.X_OK)
        return true
      } catch {
        return false
      }
    })
  if (active) throw new Error('Existing Git hooks found. Integrate the privacy hooks before replacing them.')
}
git(['config', '--local', 'core.hooksPath', '.githooks'])
console.log('Privacy pre-commit and pre-push hooks enabled for this checkout.')
