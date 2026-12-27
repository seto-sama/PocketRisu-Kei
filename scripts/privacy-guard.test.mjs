import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const scriptPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'privacy-guard.mjs')
const zeroOid = '0'.repeat(40)

async function makeRepo(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'privacy-guard-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  git(root, ['init', '-q'])
  git(root, ['config', 'user.name', 'Synthetic Test'])
  git(root, ['config', 'user.email', 'synthetic@example.invalid'])
  return root
}

function git(cwd, args, options = {}) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    ...options,
  })
  assert.equal(result.error, undefined, `git ${args[0]} should start`)
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr}`)
  return result.stdout.trim()
}

async function put(root, relativePath, contents = 'synthetic fixture\n') {
  const absolutePath = path.join(root, relativePath)
  await mkdir(path.dirname(absolutePath), { recursive: true })
  await writeFile(absolutePath, contents)
}

function stageAll(root) {
  git(root, ['add', '-A'])
}

function commit(root, message) {
  git(root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', message])
  return git(root, ['rev-parse', 'HEAD'])
}

function runGuard(root, args, input, env = {}) {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: root,
    encoding: 'utf8',
    input,
    env: { ...process.env, ...env },
  })
  assert.equal(result.error, undefined, 'privacy guard should start')
  return result
}

function assertPass(result) {
  assert.equal(result.status, 0, `expected pass, got ${result.status}: ${result.stderr}`)
}

function assertBlocked(result) {
  assert.notEqual(result.status, 0, 'expected privacy guard to reject the Git input')
  assert.match(result.stderr, /Privacy guard blocked potentially private files:/)
}

test('safe staged source passes', async t => {
  const root = await makeRepo(t)
  await put(root, 'src/feature.mjs', 'export const value = 1\n')
  stageAll(root)

  assertPass(runGuard(root, ['--staged']))
})

test('staged private file classes are rejected', async t => {
  const cases = [
    ['save directory', 'save/slot.json'],
    ['renamed database sidecar', 'exports/renamed.db-shm'],
    ['secret environment file', '.env.secret'],
    ['unknown binary', 'data/unrecognized.bin'],
    ['archive', 'exports/archive.zip'],
  ]

  for (const [label, relativePath] of cases) {
    await t.test(label, async subtest => {
      const root = await makeRepo(subtest)
      await put(root, '.gitignore', 'save/\n')
      await put(root, relativePath)
      stageAll(root)
      git(root, ['add', '-f', '--', relativePath])

      assertBlocked(runGuard(root, ['--staged']))
    })
  }
})

test('ignored untracked save is outside the staged Git input', async t => {
  const root = await makeRepo(t)
  await put(root, '.gitignore', 'save/\n')
  await put(root, 'save/ignored.json', 'synthetic ignored data\n')

  assert.equal(git(root, ['check-ignore', 'save/ignored.json']), 'save/ignored.json')
  assertPass(runGuard(root, ['--staged']))
})

test('an unstaged private file does not affect a safe index', async t => {
  const root = await makeRepo(t)
  await put(root, 'src/feature.mjs', 'export const value = 1\n')
  stageAll(root)
  commit(root, 'add safe source')
  await put(root, 'save/working-copy.json', 'synthetic unstaged data\n')

  assertPass(runGuard(root, ['--staged']))
})

test('range scan catches a prohibited file added and deleted before the head', async t => {
  const root = await makeRepo(t)
  await put(root, 'src/feature.mjs', 'export const value = 1\n')
  stageAll(root)
  const base = commit(root, 'add safe source')

  await put(root, 'save/transient.json')
  stageAll(root)
  commit(root, 'add transient private file')
  git(root, ['rm', '-q', 'save/transient.json'])
  const head = commit(root, 'remove transient private file')

  assert.equal(git(root, ['status', '--porcelain']), '')
  assertBlocked(runGuard(root, ['--range', base, head]))
})

test('pre-push checks multiple refs, skips deletions, and catches an intermediate commit', async t => {
  const root = await makeRepo(t)
  await put(root, 'src/base.mjs', 'export const base = true\n')
  stageAll(root)
  const base = commit(root, 'add safe base')

  git(root, ['remote', 'add', 'origin', 'https://example.invalid/synthetic/repository.git'])
  git(root, ['update-ref', 'refs/remotes/origin/main', base])

  await put(root, 'save/transient.json')
  stageAll(root)
  commit(root, 'add transient private file')
  git(root, ['rm', '-q', 'save/transient.json'])
  const mainHead = commit(root, 'remove transient private file')

  const input = [
    `(delete) ${zeroOid} refs/heads/obsolete ${'1'.repeat(40)}`,
    `refs/heads/new-safe ${base} refs/heads/new-safe ${zeroOid}`,
    `refs/heads/main ${mainHead} refs/heads/main ${base}`,
    '',
  ].join('\n')

  assertBlocked(runGuard(root, ['--pre-push', 'origin'], input))
  assertBlocked(
    runGuard(root, ['--pre-push', 'origin'], `refs/heads/new-topic ${mainHead} refs/heads/new-topic ${zeroOid}\n`),
  )
})

test('new-branch CI excludes other origin baselines but scans this branch history', async t => {
  const root = await makeRepo(t)
  await put(root, 'src/base.mjs', 'export const base = true\n')
  stageAll(root)
  const base = commit(root, 'add safe base')

  git(root, ['remote', 'add', 'origin', 'https://example.invalid/synthetic/repository.git'])
  git(root, ['update-ref', 'refs/remotes/origin/main', base])
  git(root, ['update-ref', 'refs/remotes/origin/topic', base])
  git(root, ['switch', '-q', '-c', 'topic'])

  await put(root, 'save/transient.json')
  stageAll(root)
  commit(root, 'add transient private file')
  git(root, ['rm', '-q', 'save/transient.json'])
  const head = commit(root, 'remove transient private file')
  git(root, ['update-ref', 'refs/remotes/origin/topic', head])
  git(root, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/topic'])

  assertBlocked(
    runGuard(root, ['--ci'], undefined, {
      BASE_SHA: '',
      GITHUB_REF: 'refs/heads/topic',
      HEAD_SHA: head,
    }),
  )
})

test('--tree scans committed files without reading dirty worktree paths', async t => {
  const root = await makeRepo(t)
  await put(root, 'src/feature.mjs', 'export const value = 1\n')
  stageAll(root)
  const head = commit(root, 'add safe source')
  await put(root, 'save/uncommitted.json', 'synthetic uncommitted data\n')

  assertPass(runGuard(root, ['--tree', head]))
})

test('changed bytes at a pinned binary fixture path are rejected', async t => {
  const root = await makeRepo(t)
  await put(
    root,
    'server/testSupport/fixtures/upstream/upstream-backup.bin',
    'synthetic replacement bytes, not a repository fixture\n',
  )
  stageAll(root)

  assertBlocked(runGuard(root, ['--staged']))
})

// Assembled at runtime so this file passes the guard itself.
const pemHeader = '-----BEGIN ' + 'PRIVATE KEY-----'
const apiKey = 'sk-' + 'a1'.repeat(16)
const email = 'person' + '@' + 'mail.co.kr'
const privateLines = [
  ['API key or token', apiKey],
  ...['sk_', 'xai-', 'csk-', 'pst-'].map(prefix => ['API key or token', prefix + 'a1'.repeat(24)]),
  ['private key', pemHeader],
  ['private key', `"${pemHeader}\\n${'Ab1+'.repeat(12)}"`],
  ['email address', email],
  ['home directory path', '/home/' + 'someone/project'],
  ['home directory path', 'C:\\\\Users\\\\' + '사람\\\\project'],
]

test('added private text is rejected by location without being printed', async t => {
  const root = await makeRepo(t)
  await put(root, 'src/a.mjs', 'first\nlast\n')
  stageAll(root)
  commit(root, 'add safe source')
  for (const [reason, text] of privateLines) {
    await put(root, 'src/a.mjs', `first\n++ ${text}\nlast\n`)
    stageAll(root)
    const result = runGuard(root, ['--staged'])
    assertBlocked(result)
    assert.ok(result.stderr.includes(`src/a.mjs:2: ${reason}`), result.stderr)
    assert.ok(!result.stderr.includes(text), 'the match must stay out of the output')
  }
})

test('placeholders and removed private text pass', async t => {
  const root = await makeRepo(t)
  await put(root, 'src/a.mjs', privateLines.map(([, text]) => text).join('\n'))
  stageAll(root)
  commit(root, 'add private text')
  await put(
    root,
    'src/a.mjs',
    [
      'person@example.com. person@SUB.EXAMPLE.TEST 1+person@users.noreply.github.com git@github.com:owner/repo.git',
      'svc@demo.iam.gserviceaccount.com pkg@1.2.3',
      '/home/node/app /Users/user/app files/home/.profile C:\\Users\\user\\app',
      '-----BEGIN PUBLIC KEY-----',
      'MII' + 'Ab1+'.repeat(12),
      'sk-ant-... -----BEGIN PRIVATE KEY-----\\nMIIBVwIB...',
    ].join('\n'),
  )
  stageAll(root)
  assertPass(runGuard(root, ['--staged']))
})

test('range scan catches private text removed before the head or added by a merge', async t => {
  const root = await makeRepo(t)
  await put(root, 'src/a.mjs', 'base\n')
  stageAll(root)
  const base = commit(root, 'add safe source')
  await put(root, 'src/a.mjs', apiKey)
  stageAll(root)
  commit(root, 'add private text')
  await put(root, 'src/a.mjs', 'base\n')
  stageAll(root)
  assertBlocked(runGuard(root, ['--range', base, commit(root, 'remove private text')]))

  git(root, ['reset', '-q', '--hard', base])
  git(root, ['switch', '-q', '-c', 'topic'])
  await put(root, 'src/b.mjs', 'topic\n')
  stageAll(root)
  commit(root, 'add topic')
  git(root, ['switch', '-q', '-'])
  git(root, ['merge', '-q', '--no-ff', '--no-commit', 'topic'])
  await put(root, 'src/b.mjs', email)
  stageAll(root)
  assertBlocked(runGuard(root, ['--range', base, commit(root, 'merge topic')]))
})

test('attributes, NUL bytes and user config cannot hide private text', async t => {
  const root = await makeRepo(t)
  git(root, ['config', 'log.showRoot', 'false'])
  git(root, ['config', 'diff.interHunkContext', '10'])
  await put(root, '.gitattributes', '*.txt -diff\n')
  await put(root, 'attribute.txt', apiKey)
  await put(root, 'nul.mjs', `\0\n${apiKey}\n`)
  stageAll(root)
  const result = runGuard(root, ['--range', zeroOid, commit(root, 'add private text')])
  assertBlocked(result)
  assert.match(result.stderr, /attribute\.txt:1 /)
  assert.match(result.stderr, /nul\.mjs:2 /)

  await put(root, 'src/a.mjs', '1\n2\n3\n')
  stageAll(root)
  commit(root, 'add safe source')
  await put(root, 'src/a.mjs', `one\n2\n${email}\n3\n`)
  stageAll(root)
  assert.match(runGuard(root, ['--staged']).stderr, /src\/a\.mjs:3: email address/)
})
