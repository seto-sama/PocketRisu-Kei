import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

// These are existing project assets, not blanket exemptions for their filenames.
const allowedBlobs = new Map([
  ['server/rpack_map.bin', '18e10e23907af0b8b15f26aae1cffc4cc4d269f5'],
  ['server/testSupport/fixtures/upstream/upstream-backup.bin', '17d8244b7b652a2eea675a18de1d200497f33728'],
  ['public/plugin_start.7z', '4fcd013a67a46490af69dbebd916d29a51944b97'],
])
const blockedPaths = [
  [/(^|\/)(save|backups|migration)\/|^logs\//i, 'runtime data directory'],
  [/^server\/testSupport\/fixtures\//, 'unreviewed local fixture'],
  [/(^|\/)\.env(?:\.|$)/i, 'local environment file'],
  [/\.(?:db|sqlite|sqlite3)(?:-(?:wal|shm|journal))?$/i, 'database or SQLite sidecar'],
  [
    /\.(?:bin|risusave|risum|risup|charx|zip|tar|gz|tgz|7z|rar|bak|backup|dump|sql|log|pem|key|p12|pfx)$/i,
    'data export, archive, log, or private key',
  ],
]
const privateText = [
  [
    /\b(?:sk-[\w-]{20,}|sk_[A-Za-z0-9]{30,}|(?:xai|csk|pst)-[A-Za-z0-9]{30,}|AIza[\w-]{35}|gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{22,}|xox[abprs]-[A-Za-z0-9-]{10,}|(?:AKIA|ASIA)[0-9A-Z]{16}\b|ya29\.[\w-]{30,}|hf_[A-Za-z0-9]{30,}|nvapi-[\w-]{30,}|gsk_[A-Za-z0-9]{30,}|pplx-[A-Za-z0-9]{30,}|eyJ[\w-]{15,}\.eyJ[\w-]{15,}\.)/,
    'API key or token',
  ],
  // A header alone on its line or followed by a real body, so quoted headers and truncated keys in tests pass.
  [/-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----(?:\s*$|(?:\\+[rn]|\s)*[A-Za-z0-9+/]{40})/, 'private key'],
  // Reserved test domains, noreply addresses, SSH remotes and service accounts are not personal.
  // The minimum lengths keep random bytes in images from matching.
  [
    /[\w.%+-]{3,}@(?!(?:[\w-]+\.)*(?:example(?:\.(?:com|net|org))?|test|invalid|noreply\.github\.com|gserviceaccount\.com)(?![\w-]|\.\w))(?!github\.com:)(?:[a-z0-9-]+\.)*[a-z0-9-]{2,}\.[a-z]{2,}/i,
    'email address',
  ],
  [
    /(?<!\w)(?:\/(?:home|Users)\/|[A-Za-z]:[\\/]+Users[\\/]+)(?!(?:user|username|you|yourname|name|node|runner|ubuntu|pi|Shared|Public)(?![\w-]|\.\w))[\p{L}\p{N}_][\p{L}\p{N}_.-]*/u,
    'home directory path',
  ],
]
// Fixed so that Git attributes and user config cannot hide lines or shift their numbers.
const patchOptions = [
  '-p',
  '-U0',
  '--inter-hunk-context=0',
  '--text',
  '--no-color',
  '--no-ext-diff',
  '--no-textconv',
  '--no-renames',
  '--no-prefix',
]
const zeroOid = /^0+$/
const oidPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const checked = new Set()
const failures = new Set()
const patchCommands = []

function git(args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function getBlockReason(filename, oid, mode) {
  const allowedOid = allowedBlobs.get(filename)
  if (allowedOid) {
    return allowedOid === oid && mode === '100644' ? undefined : 'reviewed binary asset changed'
  }
  const rule = blockedPaths.find(([pattern]) => pattern.test(filename))
  if (rule) return rule[1]
  if (mode === '160000') return 'submodule contents cannot be checked'
}

function checkEntry(filename, oid, mode) {
  const key = `${mode}:${oid}:${filename}`
  if (checked.has(key)) return
  checked.add(key)

  const reason = getBlockReason(filename, oid, mode)
  if (reason) failures.add(`${JSON.stringify(filename)}: ${reason}`)
}

// Reports where a match is, never the match itself, since CI logs are public.
function checkPatch(patch) {
  let commit = ''
  let filename = ''
  let line = 0
  let added = 0
  for (const text of patch.split('\n')) {
    if (added > 0 && text.startsWith('+')) {
      for (const [pattern, reason] of privateText) {
        if (pattern.test(text.slice(1))) failures.add(`${filename}:${line}${commit}: ${reason}`)
      }
      line++
      added--
      continue
    }
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(text)
    if (hunk) {
      line = Number(hunk[1])
      added = Number(hunk[2] ?? 1)
    } else if (text.startsWith('+++ ')) {
      filename = text.slice(4).trim()
    } else if (text.startsWith('commit ')) {
      commit = ` (${text})`
    }
  }
}

function scanTree(ref) {
  const commit = git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]).trim()
  for (const entry of git(['ls-tree', '-r', '-z', commit]).split('\0')) {
    if (!entry) continue
    const separator = entry.indexOf('\t')
    const [mode, , oid] = entry.slice(0, separator).split(' ')
    checkEntry(entry.slice(separator + 1), oid, mode)
  }
  return commit
}

function scanStaged() {
  for (const entry of git(['ls-files', '--stage', '-z']).split('\0')) {
    if (!entry) continue
    const separator = entry.indexOf('\t')
    const [mode, oid, stage] = entry.slice(0, separator).split(' ')
    if (stage !== '0') throw new Error('Resolve index conflicts before running the privacy guard.')
    checkEntry(entry.slice(separator + 1), oid, mode)
  }
  patchCommands.push(['diff', '--cached', ...patchOptions])
}

function scanChanges(commit, exclusions = []) {
  // Raw diffs provide paths and object IDs only, so private files are rejected without being read.
  const entries = git([
    'log',
    '--format=',
    '--raw',
    '--no-abbrev',
    '--no-renames',
    '--diff-filter=AMT',
    '--root',
    '-m',
    '-z',
    commit,
    ...exclusions,
    '--',
  ]).split('\0')
  for (let i = 0; i < entries.length; i++) {
    const header = entries[i].trim()
    if (!header) continue
    if (!header.startsWith(':') || entries[i + 1] === undefined) throw new Error('Unexpected Git diff metadata.')
    const [, mode, , oid] = header.slice(1).split(' ')
    checkEntry(entries[++i], oid, mode)
  }
  // Remerge diffs show only what a merge changed by hand.
  patchCommands.push([
    'log',
    '--format=commit %h',
    '--root',
    '--remerge-diff',
    ...patchOptions,
    commit,
    ...exclusions,
    '--',
  ])
}

function scanRange(base, head) {
  if (!oidPattern.test(base)) throw new Error('Expected a full base commit ID.')
  const commit = scanTree(head)
  const exclusions = zeroOid.test(base) ? [] : ['^' + git(['rev-parse', '--verify', `${base}^{commit}`]).trim()]
  scanChanges(commit, exclusions)
}

function scanPrePush(remote) {
  if (!remote) throw new Error('Missing push remote.')
  for (const line of readFileSync(0, 'utf8').split('\n')) {
    if (!line.trim()) continue
    const fields = line.trim().split(/\s+/)
    const [, localOid, , remoteOid] = fields
    if (fields.length !== 4 || !oidPattern.test(localOid) || !oidPattern.test(remoteOid)) {
      throw new Error('Unexpected pre-push ref metadata.')
    }
    if (zeroOid.test(localOid)) continue
    if (zeroOid.test(remoteOid)) {
      const commit = scanTree(localOid)
      scanChanges(commit, ['--not', `--remotes=${remote}`])
    } else {
      scanRange(remoteOid, localOid)
    }
  }
}

function scanCI() {
  const commit = process.env.HEAD_SHA || 'HEAD'
  const base = process.env.BASE_SHA
  if (base && !zeroOid.test(base)) {
    scanRange(base, commit)
  } else {
    const head = scanTree(commit)
    const ref = process.env.GITHUB_REF || ''
    const exclusions = ['--not', '--exclude=origin/HEAD']
    if (ref.startsWith('refs/heads/')) exclusions.push(`--exclude=origin/${ref.slice(11)}`)
    scanChanges(head, [...exclusions, '--remotes=origin'])
  }
}

try {
  const [mode, ...args] = process.argv.slice(2)
  switch (mode) {
    case '--staged':
      scanStaged()
      break
    case '--tree':
      scanTree(args[0] || 'HEAD')
      break
    case '--range':
      scanRange(args[0], args[1] || 'HEAD')
      break
    case '--pre-push':
      scanPrePush(args[0])
      break
    case '--ci':
      scanCI()
      break
    default:
      throw new Error(
        'Usage: privacy-guard.mjs --staged | --tree [ref] | --range <base> [head] | --pre-push <remote> | --ci',
      )
  }
  // Contents are read only once every path is known to be safe.
  if (!failures.size) for (const args of patchCommands) checkPatch(git(args))
  if (failures.size) {
    console.error(
      'Privacy guard blocked potentially private files:\n' + [...failures].map(failure => `  ${failure}`).join('\n'),
    )
    console.error(
      'Remove these files or lines from the index and from every outgoing commit. Deleting them in a later commit does not remove them from history.',
    )
    process.exitCode = 1
  } else {
    console.log(`Privacy guard passed (${patchCommands.length ? 'Git paths and added lines' : 'Git paths only'}).`)
  }
} catch (error) {
  // Git stderr may contain local details; report a generic failure instead.
  console.error('Privacy guard could not complete; commit/push/release blocked.')
  console.error(
    error.status === undefined ? error.message : 'Git metadata could not be read. Fetch missing history and retry.',
  )
  process.exitCode = 1
}
