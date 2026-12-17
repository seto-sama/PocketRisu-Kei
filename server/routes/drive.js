import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { Readable, Writable } from 'node:stream'
import { finished, pipeline } from 'node:stream/promises'
import { codes, createApiError } from '../utils/apiErrors.js'
import { readDrivePreview } from '../drivePreview.js'
import { ZipWriter } from '../utils/zip.js'
import {
  DEFAULT_TRASH_RETENTION_DAYS,
  DRIVE_TRASH_DIRECTORY as TRASH_NAME,
  isTrashExpired,
} from '../../shared/trashRetention.mjs'
import { DRIVE_PRIVATE_DIRECTORY as PRIVATE_NAME } from '../../shared/drivePrivate.mjs'
import { compareDriveEntries } from '../../shared/driveEntryOrder.mjs'

const UPLOAD_PREFIX = '.pocketrisu-upload-'
const TRASH_NAME_LOWER = TRASH_NAME.toLowerCase()
const PRIVATE_NAME_LOWER = PRIVATE_NAME.toLowerCase()
const TRASH_CLEANUP_INTERVAL_MS = 60 * 60 * 1000

function validateName(name) {
  if (
    typeof name !== 'string' ||
    !name ||
    name === '.' ||
    name === '..' ||
    /[\x00-\x1f\x7f<>:"/\\|?*]/.test(name) ||
    /[. ]$/.test(name) ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ||
    name.toLowerCase().startsWith(UPLOAD_PREFIX) ||
    Buffer.byteLength(name) > 255
  ) {
    throw createApiError(codes.INVALID_FILE_PATH, 400)
  }
  return name
}

function pathParts(value = '') {
  if (typeof value !== 'string') throw createApiError(codes.INVALID_FILE_PATH, 400)
  return value === '' ? [] : value.split('/').map(validateName)
}

function conflictPolicy(value = 'error') {
  if (!['error', 'overwrite', 'rename'].includes(value)) throw createApiError(codes.INVALID_FILE_PATH, 400)
  return value
}

async function lstatOrNull(target) {
  return fs.lstat(target).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
}

function isTrashPath(parts) {
  return parts[0]?.toLowerCase() === TRASH_NAME_LOWER
}

function isPrivatePath(parts) {
  return parts[0]?.toLowerCase() === PRIVATE_NAME_LOWER
}

function isReservedRootName(name) {
  const lower = name.toLowerCase()
  return lower === TRASH_NAME_LOWER || lower === PRIVATE_NAME_LOWER
}

// Trash contents and the private folder itself cannot be moved, renamed or deleted.
function rejectReservedEntry(parts) {
  if (isTrashPath(parts) || (parts.length === 1 && isPrivatePath(parts))) {
    throw createApiError(codes.INVALID_FILE_PATH, 400)
  }
}

function assertWritableDestination(parent, name) {
  validateName(name)
  const parentParts = pathParts(parent)
  if (isTrashPath(parentParts) || (!parentParts.length && isReservedRootName(name))) {
    throw createApiError(codes.INVALID_FILE_PATH, 400)
  }
}

function assertEntry(stat) {
  // Hard links can alias files outside the drive just as symbolic links can.
  if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()) || (stat.isFile() && stat.nlink > 1)) {
    throw createApiError(codes.DRIVE_UNSUPPORTED_ENTRY, 403)
  }
}

// Trash manifest values are { trashedAt, from }; older entries are a bare timestamp with no origin.
function trashedAt(value) {
  return typeof value === 'number' ? value : value?.trashedAt
}

function trashOrigin(value) {
  return typeof value?.from === 'string' ? value.from : null
}

function metadata(relativePath, stat) {
  return {
    path: relativePath,
    name: path.posix.basename(relativePath),
    type: stat.isDirectory() ? 'directory' : 'file',
    size: stat.isFile() ? stat.size : null,
    createdAt: stat.birthtimeMs > 0 ? stat.birthtimeMs : null,
    modifiedAt: stat.mtimeMs,
  }
}

function installDriveRoutes(
  app,
  {
    savePath,
    checkAuth,
    checkDownloadAuth,
    isPrivacyGuardActive = () => false,
    encodeThumbnail,
    getTrashRetentionDays = () => DEFAULT_TRASH_RETENTION_DAYS,
  },
) {
  const root = path.join(savePath, 'drive')
  const trashManifestPath = path.join(savePath, 'drive-trash.json')
  let mutationQueue = Promise.resolve()
  let thumbnailQueue = Promise.resolve()

  function mutate(operation) {
    const result = mutationQueue.then(operation, operation)
    mutationQueue = result.catch(() => {})
    return result
  }

  // Privacy guard: the private folder and the trash (which may hold its deleted files) do not exist.
  function assertVisible(parts) {
    if (isPrivacyGuardActive() && (isPrivatePath(parts) || isTrashPath(parts))) {
      throw createApiError(codes.DRIVE_NOT_FOUND, 404)
    }
  }

  // Every request path resolves here, so hidden paths cannot leak through a route that forgets them.
  async function resolveEntry(relativePath = '', directory = false) {
    const parts = pathParts(relativePath)
    assertVisible(parts)
    await fs.mkdir(root).catch(error => {
      if (error.code !== 'EEXIST') throw error
    })
    let current = root
    let stat = await fs.lstat(current)
    assertEntry(stat)
    if (!stat.isDirectory()) throw createApiError(codes.DRIVE_UNSUPPORTED_ENTRY, 403)
    for (const part of parts) {
      if (!stat.isDirectory()) throw createApiError(codes.DRIVE_NOT_FOUND, 404)
      current = path.join(current, part)
      stat = await fs.lstat(current)
      assertEntry(stat)
    }
    if (directory && !stat.isDirectory()) throw createApiError(codes.DRIVE_NOT_FOUND, 404)
    return { absolutePath: current, stat }
  }

  async function ensureRootDirectory(name) {
    const { absolutePath } = await resolveEntry('', true)
    const directory = path.join(absolutePath, name)
    await fs.mkdir(directory, { recursive: true })
    return directory
  }

  async function openFile(relativePath) {
    if (!pathParts(relativePath).length) throw createApiError(codes.INVALID_FILE_PATH, 400)
    const { absolutePath, stat } = await resolveEntry(relativePath)
    if (!stat.isFile()) throw createApiError(codes.DRIVE_UNSUPPORTED_ENTRY, 403)
    return { file: await fs.open(absolutePath), stat }
  }

  async function readTrashManifest() {
    try {
      return JSON.parse(await fs.readFile(trashManifestPath, 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') return {}
      throw error
    }
  }

  async function writeTrashManifest(manifest) {
    const temporaryPath = `${trashManifestPath}.tmp`
    await fs.writeFile(temporaryPath, JSON.stringify(manifest), { mode: 0o600 })
    await fs.rename(temporaryPath, trashManifestPath)
  }

  async function cleanupExpiredTrash() {
    const trashPath = await ensureRootDirectory(TRASH_NAME)
    const retentionDays = await getTrashRetentionDays()
    const manifest = await readTrashManifest()
    const expired = Object.keys(manifest).filter(name => isTrashExpired(trashedAt(manifest[name]), retentionDays))
    if (!expired.length) return
    for (const name of expired) {
      await fs.rm(path.join(trashPath, name), { recursive: true, force: true })
      delete manifest[name]
    }
    await writeTrashManifest(manifest)
  }

  function runTrashCleanup() {
    return mutate(cleanupExpiredTrash).catch(error => console.error('[Drive] Trash cleanup failed:', error))
  }

  function drivePath(parent, name) {
    return parent ? `${parent}/${name}` : name
  }

  async function optionalEntry(relativePath, resolvedParentPath) {
    const parts = pathParts(relativePath)
    if (!parts.length) return resolveEntry('', true)
    const parent = parts.slice(0, -1).join('/')
    const parentPath = resolvedParentPath ?? (await resolveEntry(parent, true)).absolutePath
    const absolutePath = path.join(parentPath, parts.at(-1))
    const stat = await lstatOrNull(absolutePath)
    if (stat) assertEntry(stat)
    return stat ? { absolutePath, stat } : null
  }

  function statFingerprint(stat) {
    return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')
  }

  // Rejects links anywhere in the tree, so copies and archives never include files from outside the drive.
  async function captureTree(absolutePath, relativePath, observations = []) {
    const stat = await fs.lstat(absolutePath)
    assertEntry(stat)
    observations.push(`${relativePath}:${statFingerprint(stat)}`)
    const children = []
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(absolutePath)).sort()) {
        children.push(await captureTree(path.join(absolutePath, name), drivePath(relativePath, name), observations))
      }
    }
    return { absolutePath, relativePath, stat, children }
  }

  async function collectMergePlan(sourcePath, destinationPath) {
    const observations = []
    const conflicts = []
    const source = await captureTree(sourcePath.absolutePath, sourcePath.relativePath, observations)

    async function compare(sourceNode, targetAbsolutePath, targetRelativePath) {
      const targetStat = await lstatOrNull(targetAbsolutePath)
      observations.push(`${targetRelativePath}:${targetStat && statFingerprint(targetStat)}`)
      if (!targetStat) return { kind: 'move', source: sourceNode, targetAbsolutePath, targetRelativePath }
      assertEntry(targetStat)
      if (sourceNode.stat.isDirectory() && targetStat.isDirectory()) {
        const children = []
        for (const child of sourceNode.children) {
          children.push(
            await compare(
              child,
              path.join(targetAbsolutePath, path.posix.basename(child.relativePath)),
              drivePath(targetRelativePath, path.posix.basename(child.relativePath)),
            ),
          )
        }
        return { kind: 'merge', source: sourceNode, targetAbsolutePath, targetRelativePath, children }
      }
      const target = await captureTree(targetAbsolutePath, targetRelativePath, observations)
      const conflict = {
        path: targetRelativePath,
        existing: metadata(targetRelativePath, target.stat),
        incoming: metadata(sourceNode.relativePath, sourceNode.stat),
      }
      conflicts.push(conflict)
      return { kind: 'conflict', source: sourceNode, target, targetAbsolutePath, targetRelativePath, conflict }
    }
    const tree = await compare(source, destinationPath.absolutePath, destinationPath.relativePath)
    conflicts.sort((a, b) => a.path.localeCompare(b.path))
    const revision = createHash('sha256').update(JSON.stringify(observations)).digest('hex')
    return { tree, conflicts, revision }
  }

  function mergeConflict(plan) {
    return createApiError(codes.DRIVE_MERGE_CONFLICT, 409, {
      revision: plan.revision,
      conflicts: plan.conflicts,
    })
  }

  function mergeChoices(plan, merge) {
    if (!merge && !plan.conflicts.length) return {}
    const choices = merge?.choices ?? {}
    if (merge?.revision !== plan.revision || plan.conflicts.some(conflict => !(conflict.path in choices))) {
      throw mergeConflict(plan)
    }
    return choices
  }

  async function freeName(directoryPath, name, directory, reserved) {
    for (let number = 0; ; number++) {
      const candidate = number ? numberedName(name, number, directory) : name
      if (!reserved?.has(candidate) && !(await lstatOrNull(path.join(directoryPath, candidate)))) return candidate
    }
  }

  async function moveEntryToTrash(absolutePath, relativePath, stat) {
    const trashPath = await ensureRootDirectory(TRASH_NAME)
    const name = await freeName(trashPath, path.posix.basename(relativePath), stat.isDirectory())
    const manifest = await readTrashManifest()
    manifest[name] = { trashedAt: Date.now(), from: relativePath }
    await writeTrashManifest(manifest)
    const target = path.join(trashPath, name)
    await fs.rename(absolutePath, target)
    return target
  }

  async function copyTree(source, target) {
    try {
      await fs.cp(source, target, { recursive: true, preserveTimestamps: true })
    } catch (error) {
      await fs.rm(target, { recursive: true, force: true })
      throw error
    }
  }

  async function mergeDirectory(sourcePath, destinationPath, merge, { copy = false } = {}) {
    const plan = await collectMergePlan(sourcePath, destinationPath)
    const choices = mergeChoices(plan, merge)
    const undo = []
    const moves = []
    const operations = []
    const emptiedDirectories = []
    async function planOperations(node, siblingNames) {
      const { source, targetAbsolutePath, targetRelativePath } = node
      if (node.kind === 'move') {
        operations.push({ source, targetAbsolutePath, targetRelativePath })
      } else if (node.kind === 'conflict') {
        const choice = choices[targetRelativePath]
        if (choice === null || choice === 'server') return
        if (choice !== 'both') {
          operations.push({ source, targetAbsolutePath, targetRelativePath, replace: node.target })
          return
        }
        const parent = path.dirname(targetAbsolutePath)
        const name = await freeName(
          parent,
          path.posix.basename(targetRelativePath),
          source.stat.isDirectory(),
          siblingNames,
        )
        siblingNames.add(name)
        operations.push({
          source,
          targetAbsolutePath: path.join(parent, name),
          targetRelativePath: path.posix.join(path.posix.dirname(targetRelativePath), name),
        })
      } else {
        const names = new Set(node.children.map(child => path.posix.basename(child.source.relativePath)))
        for (const child of node.children) await planOperations(child, names)
        if (!copy) emptiedDirectories.push(node)
      }
    }
    await planOperations(plan.tree)
    try {
      for (const { source, targetAbsolutePath, targetRelativePath, replace } of operations) {
        if (replace) {
          const trashed = await moveEntryToTrash(replace.absolutePath, targetRelativePath, replace.stat)
          undo.push(() => fs.rename(trashed, replace.absolutePath))
        }
        if (copy) {
          await copyTree(source.absolutePath, targetAbsolutePath)
          undo.push(() => fs.rm(targetAbsolutePath, { recursive: true }))
        } else {
          await fs.rename(source.absolutePath, targetAbsolutePath)
          undo.push(() => fs.rename(targetAbsolutePath, source.absolutePath))
          moves.push({ from: source.relativePath, to: targetRelativePath })
        }
      }
      for (const { source, targetRelativePath } of emptiedDirectories) {
        if ((await fs.readdir(source.absolutePath)).length) continue
        await fs.rmdir(source.absolutePath)
        undo.push(() => fs.mkdir(source.absolutePath))
        moves.push({ from: source.relativePath, to: targetRelativePath })
      }
    } catch (error) {
      for (const revert of undo.reverse()) {
        await revert().catch(failure => console.error('[Drive] Failed to roll back folder merge:', failure))
      }
      throw error
    }
    const { stat } = await resolveEntry(destinationPath.relativePath)
    const entry = metadata(destinationPath.relativePath, stat)
    return copy ? { entry } : { entry, moves }
  }

  async function destination(parent, name, overwrite = false) {
    assertWritableDestination(parent, name)
    const { absolutePath } = await resolveEntry(parent, true)
    const target = path.join(absolutePath, name)
    const existing = await lstatOrNull(target)
    if (existing) {
      if (!overwrite) throw createApiError(codes.DRIVE_ALREADY_EXISTS, 409)
      assertEntry(existing)
      if (!existing.isFile()) throw createApiError(codes.DRIVE_ALREADY_EXISTS, 409)
    }
    return target
  }

  function numberedName(name, number, directory = false) {
    const extension = directory ? '' : path.extname(name)
    const stem = Array.from(name.slice(0, name.length - extension.length))
    const suffix = ` (${number})${extension}`
    while (stem.length && Buffer.byteLength(stem.join('') + suffix) > 255) stem.pop()
    if (!stem.length) throw createApiError(codes.INVALID_FILE_PATH, 400)
    return validateName(stem.join('') + suffix)
  }

  async function publishEntry(parent, name, conflict, directory, write) {
    for (let number = 0; ; number++) {
      const finalName = number ? numberedName(name, number, directory) : name
      try {
        const target = await destination(parent, finalName, conflict === 'overwrite')
        await write(target)
        return metadata(parent ? `${parent}/${finalName}` : finalName, await fs.lstat(target))
      } catch (error) {
        if (conflict !== 'rename' || error.code !== codes.DRIVE_ALREADY_EXISTS) throw error
      }
    }
  }

  function publishFile(sourcePath, parent, name, conflict) {
    return publishEntry(parent, name, conflict, false, target => fs.rename(sourcePath, target))
  }

  async function copyFileEntry(sourcePath, parent, name, conflict) {
    return publishEntry(parent, name, conflict, false, async target => {
      // Keep the destination intact until its replacement is complete.
      const temporaryPath = path.join(path.dirname(target), UPLOAD_PREFIX + randomUUID())
      await copyTree(sourcePath, temporaryPath)
      await fs.rename(temporaryPath, target)
    })
  }

  async function transferEntry(body, copy) {
    const relativePath = body?.path
    const parts = pathParts(relativePath)
    if (!parts.length) throw createApiError(codes.INVALID_FILE_PATH, 400)
    rejectReservedEntry(parts)
    const name = validateName(body?.name)
    const conflict = conflictPolicy(body?.conflict)
    const source = await resolveEntry(relativePath)
    const sourceParent = parts.slice(0, -1).join('/')
    const destinationParent = body?.destination === undefined ? sourceParent : body.destination
    assertWritableDestination(destinationParent, name)
    const destinationEntry = await resolveEntry(destinationParent, true)
    if (source.stat.isDirectory()) {
      if (`${destinationParent}/`.startsWith(`${relativePath}/`)) throw createApiError(codes.INVALID_FILE_PATH, 400)
    }
    const targetRelativePath = drivePath(destinationParent, name)
    if (!copy && targetRelativePath === relativePath) return { entry: metadata(relativePath, source.stat), moves: [] }
    const existing = await optionalEntry(targetRelativePath, destinationEntry.absolutePath)
    if (copy && targetRelativePath === relativePath && conflict === 'overwrite') {
      return { entry: metadata(relativePath, source.stat) }
    }
    if (source.stat.isDirectory() && conflict === 'overwrite' && (body.merge || existing?.stat.isDirectory())) {
      return mergeDirectory(
        { absolutePath: source.absolutePath, relativePath },
        {
          absolutePath: existing?.absolutePath ?? path.join(destinationEntry.absolutePath, name),
          relativePath: targetRelativePath,
        },
        body.merge,
        { copy },
      )
    }
    if (existing && conflict === 'overwrite' && source.stat.isDirectory() !== existing.stat.isDirectory()) {
      throw createApiError(codes.DRIVE_ALREADY_EXISTS, 409)
    }
    let entry
    if (copy) {
      await captureTree(source.absolutePath, relativePath)
      entry = source.stat.isFile()
        ? await copyFileEntry(source.absolutePath, destinationParent, name, conflict)
        : await publishEntry(destinationParent, name, conflict, true, target => copyTree(source.absolutePath, target))
    } else {
      entry = source.stat.isFile()
        ? await publishFile(source.absolutePath, destinationParent, name, conflict)
        : await publishEntry(destinationParent, name, conflict, true, target => fs.rename(source.absolutePath, target))
    }
    return copy ? { entry } : { entry, moves: [{ from: relativePath, to: entry.path }] }
  }

  async function streamZipFolder(res, tree) {
    const abortController = new AbortController()
    const options = { compressionMethod: 0, signal: abortController.signal, useWebWorkers: false }
    const zip = new ZipWriter(Writable.toWeb(res), { useWebWorkers: false, zip64: true })
    const onClose = () => {
      if (res.writableFinished) return
      abortController.abort(new Error('Drive download aborted'))
    }
    res.once('close', onClose)

    async function addTree(node, archivePath) {
      if (node.stat.isDirectory()) {
        await zip.add(`${archivePath}/`, null, { ...options, directory: true })
        for (const child of node.children) {
          await addTree(child, `${archivePath}/${path.posix.basename(child.relativePath)}`)
        }
        return
      }
      const { file } = await openFile(node.relativePath)
      const input = file.createReadStream({ autoClose: false, highWaterMark: 64 * 1024 })
      try {
        await zip.add(archivePath, Readable.toWeb(input), options)
      } finally {
        input.destroy()
        await file.close()
      }
    }
    try {
      await addTree(tree, path.posix.basename(tree.relativePath))
      await zip.close()
    } catch (error) {
      abortController.abort(error)
      if (!res.destroyed) res.destroy(error)
      throw error
    } finally {
      res.off('close', onClose)
    }
  }

  function route(method, url, handler, download = false) {
    app[method](url, async (req, res, next) => {
      if (!(await (download ? checkDownloadAuth : checkAuth)(req, res))) return
      res.set('Cache-Control', 'no-store, no-transform')
      try {
        await handler(req, res)
      } catch (error) {
        if (res.destroyed) return
        if (res.headersSent) {
          res.destroy(error)
          return
        }
        if (!error.statusCode) {
          const mapping = {
            ENOENT: [codes.DRIVE_NOT_FOUND, 404],
            ENOTDIR: [codes.DRIVE_NOT_FOUND, 404],
            EEXIST: [codes.DRIVE_ALREADY_EXISTS, 409],
            ENOTEMPTY: [codes.DRIVE_ALREADY_EXISTS, 409],
            ELOOP: [codes.DRIVE_UNSUPPORTED_ENTRY, 403],
            ENOSPC: [codes.INSUFFICIENT_STORAGE, 507],
            EDQUOT: [codes.INSUFFICIENT_STORAGE, 507],
          }
          const [code, status] = mapping[error.code] || [codes.DRIVE_UNAVAILABLE, 500]
          error = createApiError(code, status)
        }
        next(error)
      }
    })
  }
  route('get', '/api/drive', async (req, res) => {
    const relativePath = req.query.path ?? ''
    const requestedParts = pathParts(relativePath)
    assertVisible(requestedParts)
    if (isTrashPath(requestedParts)) await ensureRootDirectory(TRASH_NAME)
    if (requestedParts.length === 1 && isPrivatePath(requestedParts)) await ensureRootDirectory(PRIVATE_NAME)
    const { absolutePath } = await resolveEntry(relativePath, true)
    const entries = []
    for (const name of await fs.readdir(absolutePath)) {
      const child = relativePath ? `${relativePath}/${name}` : name
      try {
        validateName(name)
        const stat = await fs.lstat(path.join(absolutePath, name))
        // Reserved folders are reached from the sidebar, not the root listing.
        if (!relativePath && isReservedRootName(name) && stat.isDirectory()) continue
        assertEntry(stat)
        entries.push(metadata(child, stat))
      } catch (error) {
        if (error.code !== 'ENOENT' && ![codes.INVALID_FILE_PATH, codes.DRIVE_UNSUPPORTED_ENTRY].includes(error.code)) {
          throw error
        }
      }
    }
    entries.sort(compareDriveEntries)
    res.json({ path: relativePath, entries })
  })
  route('get', '/api/drive/metadata', async (req, res) => {
    const relativePath = req.query.path
    pathParts(relativePath)
    if (!relativePath) throw createApiError(codes.INVALID_FILE_PATH, 400)
    const { stat } = await resolveEntry(relativePath)
    res.json(metadata(relativePath, stat))
  })
  route('post', '/api/drive/directory', async (req, res) => {
    const parent = req.body?.path ?? ''
    const name = validateName(req.body?.name)
    const conflict = conflictPolicy(req.body?.conflict)
    const entry = await mutate(async () => {
      assertWritableDestination(parent, name)
      if (conflict === 'overwrite') {
        const existing = await optionalEntry(drivePath(parent, name))
        if (existing) {
          if (!existing.stat.isDirectory()) throw createApiError(codes.DRIVE_ALREADY_EXISTS, 409)
          return metadata(drivePath(parent, name), existing.stat)
        }
      }
      return publishEntry(parent, name, conflict, true, target => fs.mkdir(target))
    })
    res.status(201).json({ entry })
  })
  route('patch', '/api/drive/rename', async (req, res) => {
    res.json(await mutate(() => transferEntry(req.body, false)))
  })
  route('post', '/api/drive/copy', async (req, res) => {
    res.json(await mutate(() => transferEntry(req.body, true)))
  })
  route('delete', '/api/drive/entry', async (req, res) => {
    const relativePath = req.body?.path
    const parts = pathParts(relativePath)
    if (!parts.length) throw createApiError(codes.INVALID_FILE_PATH, 400)
    rejectReservedEntry(parts)
    await mutate(async () => {
      const { absolutePath, stat } = await resolveEntry(relativePath)
      await moveEntryToTrash(absolutePath, relativePath, stat)
    })
    res.json({ ok: true })
  })
  route('delete', '/api/drive/trash', async (_req, res) => {
    assertVisible([TRASH_NAME])
    await mutate(async () => {
      const absolutePath = await ensureRootDirectory(TRASH_NAME)
      for (const name of await fs.readdir(absolutePath)) {
        await fs.rm(path.join(absolutePath, name), { recursive: true })
      }
      await writeTrashManifest({})
    })
    res.json({ ok: true })
  })

  function trashEntryParts(relativePath) {
    const parts = pathParts(relativePath)
    if (!isTrashPath(parts) || parts.length < 2) throw createApiError(codes.INVALID_FILE_PATH, 400)
    return parts
  }

  async function ensureDirectoryPath(relativePath) {
    let current = ''
    for (const part of pathParts(relativePath)) {
      const existing = await optionalEntry(drivePath(current, part))
      if (!existing) await publishEntry(current, part, 'error', true, target => fs.mkdir(target))
      else if (!existing.stat.isDirectory()) throw createApiError(codes.DRIVE_ALREADY_EXISTS, 409)
      current = drivePath(current, part)
    }
  }

  // Only top-level trash entries have a manifest record; nested ones leave with their parent.
  async function forgetTrashEntry(parts, manifest) {
    if (parts.length !== 2) return
    manifest ??= await readTrashManifest()
    delete manifest[parts[1]]
    await writeTrashManifest(manifest)
  }

  // Entries trashed before origins were recorded go back to the drive root.
  route('post', '/api/drive/trash/restore', async (req, res) => {
    const relativePath = req.body?.path
    const parts = trashEntryParts(relativePath)
    const entry = await mutate(async () => {
      const source = await resolveEntry(relativePath)
      const manifest = await readTrashManifest()
      const origin = trashOrigin(manifest[parts[1]]) ?? parts[1]
      const originalParts = pathParts([origin, ...parts.slice(2)].join('/'))
      const parent = originalParts.slice(0, -1).join('/')
      await ensureDirectoryPath(parent)
      const name = originalParts.at(-1)
      const restored = source.stat.isDirectory()
        ? await publishEntry(parent, name, 'rename', true, target => fs.rename(source.absolutePath, target))
        : await publishFile(source.absolutePath, parent, name, 'rename')
      await forgetTrashEntry(parts, manifest)
      return restored
    })
    res.json({ entry })
  })
  route('delete', '/api/drive/trash/entry', async (req, res) => {
    const relativePath = req.body?.path
    const parts = trashEntryParts(relativePath)
    await mutate(async () => {
      const { absolutePath } = await resolveEntry(relativePath)
      await fs.rm(absolutePath, { recursive: true })
      await forgetTrashEntry(parts)
    })
    res.json({ ok: true })
  })
  route('put', '/api/drive/file', async (req, res) => {
    if (req.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/octet-stream') {
      res.status(415).json({ error: 'Upload requires application/octet-stream' })
      return
    }
    const relativePath = req.query.path ?? ''
    const name = validateName(req.query.name)
    const conflict = conflictPolicy(req.query.conflict)
    if (conflict === 'rename') {
      assertWritableDestination(relativePath, name)
      await resolveEntry(relativePath, true)
    } else await destination(relativePath, name, conflict === 'overwrite')
    const temporaryPath = path.join(root, UPLOAD_PREFIX + randomUUID())
    try {
      const file = await fs.open(temporaryPath, 'wx', 0o600)
      const output = file.createWriteStream()
      const abort = () => output.destroy(new Error('Upload aborted'))
      req.once('aborted', abort)
      req.once('error', abort)
      try {
        // Unlike pipeline(req, ...), a disk error must not destroy the response socket.
        const completion = finished(output)
        if (req.destroyed) abort()
        else req.pipe(output)
        await completion
      } finally {
        req.unpipe(output)
        req.off('aborted', abort)
        req.off('error', abort)
        if (!req.complete && !req.destroyed) req.resume()
        await file.close()
      }
      const entry = await mutate(() => publishFile(temporaryPath, relativePath, name, conflict))
      res.status(201).json({ entry })
    } finally {
      await fs.rm(temporaryPath, { force: true })
    }
  })
  route(
    'get',
    '/api/drive/thumbnail',
    async (req, res) => {
      const relativePath = req.query.path
      const { stat } = await resolveEntry(relativePath)
      if (!stat.isFile()) throw createApiError(codes.DRIVE_UNSUPPORTED_ENTRY, 403)
      const etag = `"${statFingerprint(stat)}"`
      res.set('Cache-Control', 'private, no-cache, no-transform')
      res.set('ETag', etag)
      if (req.fresh) return res.status(304).end()
      const build = thumbnailQueue.then(async () => {
        if (res.destroyed) return null
        const { file } = await openFile(relativePath)
        try {
          const input = await readDrivePreview(file, relativePath, stat)
          return input && !res.destroyed ? await encodeThumbnail(input) : null
        } catch {
          return null
        } finally {
          await file.close()
        }
      })
      thumbnailQueue = build.catch(() => {})
      const thumbnail = await build
      if (res.destroyed) return
      if (!thumbnail) {
        res.removeHeader('ETag')
        res.set('Cache-Control', 'no-store, no-transform')
        return res.status(204).end()
      }
      res.type('image/webp')
      res.set('X-Content-Type-Options', 'nosniff')
      res.send(thumbnail.buffer)
    },
    true,
  )
  route(
    'get',
    '/api/drive/download',
    async (req, res) => {
      const relativePath = req.query.path
      const parts = pathParts(relativePath)
      if (!parts.length) throw createApiError(codes.INVALID_FILE_PATH, 400)
      const resolved = await resolveEntry(relativePath)
      if (resolved.stat.isDirectory()) {
        const tree = await captureTree(resolved.absolutePath, relativePath)
        res.attachment(`${path.posix.basename(relativePath)}.zip`)
        res.type('application/zip')
        res.set('X-Content-Type-Options', 'nosniff')
        await streamZipFolder(res, tree)
        return
      }
      const { file, stat } = await openFile(relativePath)
      try {
        res.attachment(path.posix.basename(relativePath))
        res.type('application/octet-stream')
        res.set('X-Content-Type-Options', 'nosniff')
        res.set('Content-Length', String(stat.size))
        await pipeline(file.createReadStream(), res)
      } finally {
        await file.close()
      }
    },
    true,
  )
  void runTrashCleanup()
  const trashCleanupTimer = setInterval(runTrashCleanup, TRASH_CLEANUP_INTERVAL_MS)
  trashCleanupTimer.unref()
  return {
    refreshTrashRetention: runTrashCleanup,
    stopTrashCleanup() {
      clearInterval(trashCleanupTimer)
      return mutationQueue
    },
  }
}

export { installDriveRoutes }
