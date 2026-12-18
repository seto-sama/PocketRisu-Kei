// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import ServerDrive from './ServerDrive.svelte'
import { language } from 'src/lang'
import { DBState } from 'src/ts/stores.svelte'
import { DRIVE_TRASH_DIRECTORY as trashPath } from 'src/ts/trashRetention'
import { apiErrorCodes } from 'src/ts/network/apiError'
import { SaveConflictCancelledError } from 'src/ts/storage/saveConflict.svelte'

const {
  storage,
  notifyError,
  mdViewport,
  chooseConflictComparison,
  importFile,
  getCharacterImageFormat,
  showPopupEditor,
  dbState,
} = vi.hoisted(() => {
  return {
    storage: {
      listDrive: vi.fn(),
      driveMetadata: vi.fn(),
      renameDriveEntry: vi.fn(),
      copyDriveEntry: vi.fn(),
      createDriveDirectory: vi.fn(),
      uploadDriveFile: vi.fn(),
      downloadDriveFile: vi.fn(),
      deleteDriveEntry: vi.fn(),
      emptyDriveTrash: vi.fn(),
      driveThumbnailUrl: vi.fn(),
      readDriveFile: vi.fn(),
      restoreDriveTrashEntry: vi.fn(),
      deleteDriveTrashEntry: vi.fn(),
    },
    notifyError: vi.fn(),
    mdViewport: { current: true },
    chooseConflictComparison: vi.fn(),
    importFile: vi.fn(),
    getCharacterImageFormat: vi.fn(),
    showPopupEditor: vi.fn(),
    dbState: { db: { serverDriveShortcuts: [] as string[], trashRetentionDays: 3 } },
  }
})
vi.mock('src/ts/storage/client', () => ({ forageStorage: storage }))
vi.mock('src/ts/gui/breakpoints', () => ({ mdViewport, isTouchDevice: { current: false } }))
vi.mock('src/ts/alert.svelte', () => ({ notifyError, notifySuccess: vi.fn() }))
vi.mock('src/ts/storage/saveConflict.svelte', async importOriginal => {
  const original = await importOriginal<typeof import('src/ts/storage/saveConflict.svelte')>()
  return { ...original, chooseConflictComparison }
})
vi.mock('src/ts/characterCards', () => ({ importFile, getCharacterImageFormat }))
vi.mock('src/ts/parser/htmlSanitize', () => ({ parseMarkdownSafe: (text: string) => text }))
vi.mock('src/ts/stores.svelte', () => ({ showPopupEditor, DBState: dbState }))

let component: ReturnType<typeof mount>
const folder = { name: 'Documents', path: 'Documents', type: 'directory', size: null, createdAt: 100, modifiedAt: 200 }
const file = {
  name: 'report.txt',
  path: 'Documents/report.txt',
  type: 'file',
  size: 10,
  createdAt: 100,
  modifiedAt: 200,
}
const renameResult = <T>(entry: T, moves: Array<{ from: string; to: string }> = []) => ({ entry, moves })
let rootEntries: Array<typeof folder | typeof file>
let files: Array<typeof folder | typeof file>
let trashEntries: (typeof file)[]

function parentPath(path: string) {
  const separator = path.lastIndexOf('/')
  return separator < 0 ? '' : path.slice(0, separator)
}

function dispatchDrag(target: EventTarget, type: string, dataTransfer = new DataTransfer()) {
  const event = new DragEvent(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
  target.dispatchEvent(event)
  return { event, dataTransfer }
}

async function mountDrive() {
  const target = document.createElement('div')
  document.body.appendChild(target)
  component = mount(ServerDrive, { target })
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('Documents')
}

function button(label: string, root: ParentNode = document) {
  const result = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
    element => element.textContent?.trim() === label || element.getAttribute('aria-label') === label,
  )
  expect(result, label).toBeDefined()
  return result!
}

function menuItems() {
  return document.querySelectorAll<HTMLElement>('[role="menu"][data-state="open"] [role="menuitem"]')
}

function entry(name: string) {
  const result = [...document.querySelectorAll<HTMLButtonElement>('main button')].find(element =>
    element.textContent?.includes(name),
  )
  expect(result, name).toBeDefined()
  return result!
}

async function openDocuments() {
  entry('Documents').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('report.txt')
}

function menuItem(label: string) {
  const result = [...menuItems()].find(item => item.textContent?.trim() === label)
  expect(result, label).toBeDefined()
  return result!
}

async function contextMenu(target: string | HTMLElement) {
  ;(typeof target === 'string' ? entry(target) : target).dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 100, clientY: 100 }),
  )
  await expect.poll(() => document.querySelector('[role="menu"][data-state="open"]')).not.toBeNull()
}

function dialog(title: string) {
  const result = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
    element => document.getElementById(element.getAttribute('aria-labelledby')!)?.textContent === title,
  )
  expect(result, title).toBeDefined()
  return result!
}

function folderMergeDialog(name: string) {
  const result = document.querySelector<HTMLElement>('[role="alertdialog"]')
  expect(result).not.toBeNull()
  expect(document.getElementById(result!.getAttribute('aria-labelledby')!)?.textContent).toBe(
    language.serverDrive.mergeFolders,
  )
  expect(document.getElementById(result!.getAttribute('aria-describedby')!)?.textContent).toBe(
    language.serverDrive.folderConflict.replace('{name}', name),
  )
  expect([...result!.querySelectorAll('button')].map(element => element.textContent?.trim()).sort()).toEqual(
    [language.no, language.yes].sort(),
  )
  return result!
}

function chooseUpload(name = 'report.txt') {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
  Object.defineProperty(input, 'files', { value: [new File(['replacement'], name)], configurable: true })
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

async function submitName(value: string) {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${language.name}"]`)!
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
  document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

beforeEach(async () => {
  vi.resetAllMocks()
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:drive-preview')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  localStorage.clear()
  mdViewport.current = true
  const db = $state({ serverDriveShortcuts: [] as string[], trashRetentionDays: 3 })
  dbState.db = db
  rootEntries = [{ ...folder }]
  files = [{ ...file }]
  trashEntries = []
  storage.listDrive.mockImplementation(async (path: string) => ({
    path,
    entries:
      path === trashPath ? trashEntries : [...rootEntries, ...files].filter(entry => parentPath(entry.path) === path),
  }))
  storage.emptyDriveTrash.mockImplementation(async () => {
    trashEntries = []
  })
  storage.driveThumbnailUrl.mockImplementation(
    entry => `/thumbnail?path=${encodeURIComponent(entry.path)}&v=${entry.modifiedAt}:${entry.size}`,
  )
  storage.readDriveFile.mockResolvedValue(new File([], 'import-file'))
  storage.driveMetadata.mockImplementation(async (path: string) => {
    const found = [...rootEntries, ...files].find(entry => entry.path === path)
    return found ? { ...found, size: found.type === 'directory' ? null : 42 } : { ...file, size: 42, path }
  })
  storage.createDriveDirectory.mockImplementation(async (path: string, name: string) => {
    const saved = { ...folder, name, path: path ? `${path}/${name}` : name }
    if (path) files = [...files.filter(item => item.path !== saved.path), saved]
    else rootEntries = [...rootEntries.filter(item => item.path !== saved.path), saved]
    return saved
  })
  storage.renameDriveEntry.mockImplementation(
    async (path: string, name: string, _policy: string, _merge: unknown, destination = '') => {
      const existing =
        [...rootEntries, ...files].find(item => item.path === path) ??
        (path === folder.path ? folder : { ...file, path })
      const destinationPath = destination ? `${destination}/${name}` : name
      const saved = { ...existing, name, path: destinationPath }
      const descendants = [...rootEntries, ...files]
        .filter(item => item.path.startsWith(path + '/'))
        .map(item => ({ ...item, path: `${destinationPath}${item.path.slice(path.length)}` }))
      rootEntries = rootEntries.filter(item => item.path !== path && !item.path.startsWith(path + '/'))
      files = files.filter(item => item.path !== path && !item.path.startsWith(path + '/'))
      const targetList = parentPath(destinationPath) ? files : rootEntries
      if (targetList === files) files = [...files.filter(item => item.path !== destinationPath), saved, ...descendants]
      else rootEntries = [...rootEntries.filter(item => item.path !== destinationPath), saved, ...descendants]
      return renameResult(saved, [{ from: path, to: destinationPath }])
    },
  )
  storage.uploadDriveFile.mockImplementation(async (_path, uploaded, _signal, mode) => {
    const name = mode === 'rename' ? 'report (1).txt' : uploaded.name
    const saved = { ...file, name, path: `Documents/${name}`, size: uploaded.size }
    files = [...files.filter(item => item.path !== saved.path), saved]
    return saved
  })
  chooseConflictComparison.mockResolvedValue([])
  importFile.mockResolvedValue(true)
  await mountDrive()
})

afterEach(async () => {
  if (component) await unmount(component)
  vi.useRealTimers()
  document.body.replaceChildren()
  localStorage.clear()
})

it('navigates the grid and shows fresh file properties only when requested from the context menu', async () => {
  expect(dialog(language.serverDrive.title)).toBeDefined()
  await openDocuments()
  button(language.serverDrive.back).click()
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('Documents')
  button(language.serverDrive.forward).click()
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('report.txt')
  entry('report.txt').click()
  await tick()
  expect(storage.driveMetadata).not.toHaveBeenCalled()
  await contextMenu('report.txt')
  menuItem(language.serverDrive.metadata).click()
  await expect.poll(() => storage.driveMetadata).toHaveBeenCalledWith('Documents/report.txt', expect.anything())
  button(language.close, dialog(language.serverDrive.metadata)).click()
  await tick()
  button(language.serverDrive.up).click()
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('Documents')
})

it('previews a preset without downloading and imports it only from the preview', async () => {
  const name = 'prompt.risupreset'
  const imported = { ...file, name, path: `Documents/${name}` }
  files = [...files, imported]
  storage.readDriveFile.mockResolvedValueOnce(new File(['contents'], name))
  await openDocuments()
  entry(name).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  const preview = await vi.waitFor(() => dialog(name))
  expect(storage.readDriveFile).not.toHaveBeenCalled()
  button(language.serverDrive.import, preview).click()
  await expect.poll(() => importFile).toHaveBeenCalledOnce()
  expect(storage.readDriveFile).toHaveBeenCalledWith(imported.path, expect.any(AbortSignal))
  expect(importFile).toHaveBeenCalledWith(name, expect.any(File))
  expect(storage.downloadDriveFile).not.toHaveBeenCalled()
  await expect.poll(() => document.querySelector('[role="dialog"]')).toBeNull()
})

it('copies into the current folder using the existing numbered-name conflict choice', async () => {
  await openDocuments()
  storage.copyDriveEntry.mockResolvedValueOnce({ ...file, name: 'report (1).txt', path: 'Documents/report (1).txt' })
  await contextMenu('report.txt')
  menuItem(language.copy).click()
  await tick()
  await contextMenu(document.querySelector('main')!)
  expect([...menuItems()].map(item => item.textContent?.trim())).toEqual([
    language.serverDrive.newFolder,
    language.serverDrive.upload,
    language.paste,
  ])
  menuItem(language.paste).click()
  await expect.poll(() => document.querySelector('[role="alertdialog"]')).not.toBeNull()
  button(language.serverDrive.keepBoth, document.querySelector('[role="alertdialog"]')!).click()
  await expect
    .poll(() => storage.copyDriveEntry)
    .toHaveBeenCalledExactlyOnceWith('Documents/report.txt', 'report.txt', 'rename', undefined, 'Documents')
  expect(storage.renameDriveEntry).not.toHaveBeenCalled()
})

it('pastes multiple cut entries in another folder and clears the cut clipboard', async () => {
  rootEntries = [...rootEntries, { ...folder, name: 'Archive', path: 'Archive' }]
  files = [...files, { ...file, name: 'a.txt', path: 'Documents/a.txt' }]
  await openDocuments()
  entry('report.txt').click()
  entry('a.txt').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
  await contextMenu('a.txt')
  menuItem(language.cut).click()
  await tick()
  button(language.serverDrive.up).click()
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('Archive')
  entry('Archive').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  await expect.poll(() => storage.listDrive).toHaveBeenLastCalledWith('Archive', expect.any(AbortSignal))
  await expect.poll(() => document.querySelector('main')?.textContent).toContain(language.serverDrive.empty)
  await contextMenu(document.querySelector('main')!)
  menuItem(language.paste).click()
  await expect.poll(() => storage.renameDriveEntry).toHaveBeenCalledTimes(2)
  expect(
    storage.renameDriveEntry.mock.calls.map(([path, name, conflict, merge, destination]) => ({
      path,
      name,
      conflict,
      merge,
      destination,
    })),
  ).toEqual([
    { path: 'Documents/a.txt', name: 'a.txt', conflict: 'error', merge: undefined, destination: 'Archive' },
    {
      path: 'Documents/report.txt',
      name: 'report.txt',
      conflict: 'error',
      merge: undefined,
      destination: 'Archive',
    },
  ])
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('report.txt')
  await contextMenu(document.querySelector('main')!)
  expect(menuItem(language.paste).getAttribute('aria-disabled')).toBe('true')
  expect(storage.copyDriveEntry).not.toHaveBeenCalled()
})

it('aborts a pending file read when the explorer unmounts before import', async () => {
  const character = { ...file, name: 'card.charx', path: 'Documents/card.charx' }
  files = [...files, character]
  let completeRead!: (data: File) => void
  let signal!: AbortSignal
  storage.readDriveFile.mockImplementationOnce((_path, requestSignal) => {
    signal = requestSignal
    return new Promise(resolve => {
      completeRead = resolve
    })
  })
  await openDocuments()
  entry(character.name).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  button(language.serverDrive.import, await vi.waitFor(() => dialog(character.name))).click()
  await expect.poll(() => storage.readDriveFile).toHaveBeenCalledOnce()
  const pendingRead = storage.readDriveFile.mock.results[0].value as Promise<File>
  await unmount(component)
  component = undefined
  expect(signal.aborted).toBe(true)
  completeRead(new File(['contents'], character.name))
  await pendingRead
  await Promise.resolve()
  expect(importFile).not.toHaveBeenCalled()
  expect(storage.downloadDriveFile).not.toHaveBeenCalled()
})

it('keeps a failed rename editable and refreshes after a successful retry', async () => {
  await openDocuments()
  storage.renameDriveEntry.mockRejectedValueOnce(new Error('Drive unavailable'))
  await contextMenu('report.txt')
  menuItem(language.serverDrive.rename).click()
  await tick()
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${language.name}"]`)!
  await submitName('new.txt')
  await expect.poll(() => document.querySelector('[role="alert"]')?.textContent).toContain('Drive unavailable')
  expect(input.disabled).toBe(false)
  storage.renameDriveEntry.mockImplementationOnce(async () => {
    const saved = { ...file, name: 'new.txt', path: 'Documents/new.txt' }
    files = [saved]
    return renameResult(saved)
  })
  await submitName('new.txt')
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('new.txt')
})

it.each(['overwrite', 'rename', 'cancel'] as const)(
  'offers %s when renaming a file onto an existing file',
  async choice => {
    const existing = { ...file, name: 'archive.txt', path: 'Documents/archive.txt' }
    files = [{ ...file }, existing]
    await openDocuments()
    await contextMenu('report.txt')
    menuItem(language.serverDrive.rename).click()
    await tick()
    await submitName('archive.txt')
    await expect.poll(() => document.querySelector('[role="alertdialog"]')).not.toBeNull()
    expect(storage.renameDriveEntry).not.toHaveBeenCalled()
    const alert = document.querySelector('[role="alertdialog"]')!
    const label =
      choice === 'overwrite'
        ? language.serverDrive.overwrite
        : choice === 'rename'
          ? language.serverDrive.keepBoth
          : language.cancel
    if (choice !== 'cancel') {
      const saved =
        choice === 'rename' ? { ...existing, name: 'archive (1).txt', path: 'Documents/archive (1).txt' } : existing
      storage.renameDriveEntry.mockImplementationOnce(async (_path: string, _name: string, policy: string) => {
        expect(policy).toBe(choice)
        files = [...files.filter(item => item.path !== file.path && item.path !== existing.path), saved]
        return renameResult(saved)
      })
    }
    button(label, alert).click()
    if (choice === 'cancel') {
      await expect.poll(() => document.querySelector('[role="alertdialog"]')).toBeNull()
      expect(storage.renameDriveEntry).not.toHaveBeenCalled()
      expect(document.querySelector('main')?.textContent).toContain('report.txt')
      expect(document.querySelector('main')?.textContent).toContain('archive.txt')
    } else {
      const savedName = choice === 'rename' ? 'archive (1).txt' : 'archive.txt'
      await expect.poll(() => storage.renameDriveEntry).toHaveBeenCalledOnce()
      await expect.poll(() => document.querySelector(`input[aria-label="${language.name}"]`)).toBeNull()
      await expect.poll(() => document.querySelector('main')?.textContent).toContain(savedName)
      expect(storage.renameDriveEntry).toHaveBeenCalledExactlyOnceWith(
        'Documents/report.txt',
        'archive.txt',
        choice,
        undefined,
        'Documents',
      )
      if (choice === 'overwrite') expect(document.querySelector('main')?.textContent).not.toContain('report.txt')
    }
    expect(notifyError).not.toHaveBeenCalled()
  },
)

it('merges a renamed folder with destination previews and choices keyed by full conflict path', async () => {
  const existing = { ...folder, name: 'Archive', path: 'Archive' }
  rootEntries = [{ ...folder }, existing]
  button(language.serverDrive.refresh).click()
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('Archive')
  DBState.db.serverDriveShortcuts = ['Documents', 'Documents/sub', 'Documents/sub/deep', 'Documents-old']
  const names = ['skip.txt', 'server.txt', 'local.txt', 'both.txt']
  const conflicts = names.map(name => ({
    path: `Archive/sub/${name}`,
    existing: { ...file, name, path: `Archive/sub/${name}` },
    incoming: { ...file, name, path: `Documents/sub/${name}` },
  }))
  const plan = { revision: 'revision-1', conflicts }
  storage.renameDriveEntry.mockRejectedValueOnce({
    status: 409,
    code: apiErrorCodes.DRIVE_MERGE_CONFLICT,
    details: plan,
  })
  storage.renameDriveEntry.mockResolvedValueOnce(
    renameResult(existing, [
      { from: 'Documents/sub', to: 'Archive/sub' },
      { from: 'Documents/sub/deep', to: 'Archive/renamed-deep' },
    ]),
  )
  chooseConflictComparison.mockResolvedValueOnce([null, 'server', 'local', 'both'])
  await contextMenu('Documents')
  menuItem(language.serverDrive.rename).click()
  await tick()
  await submitName('Archive')
  await expect.poll(() => document.querySelector('[role="alertdialog"]')).not.toBeNull()
  button(language.yes, folderMergeDialog('Archive')).click()
  await expect.poll(() => storage.renameDriveEntry).toHaveBeenCalledTimes(2)
  const comparison = chooseConflictComparison.mock.calls[0][0]
  expect(comparison.items).toHaveLength(4)
  expect(comparison.items[0].blocks[0].server).toMatchObject({
    name: 'skip.txt',
    text: expect.stringContaining('Archive/sub/skip.txt'),
  })
  expect(comparison.items[0].blocks[0].local).toMatchObject({
    name: 'skip.txt',
    text: expect.stringContaining('Documents/sub/skip.txt'),
  })
  expect(storage.renameDriveEntry).toHaveBeenNthCalledWith(1, 'Documents', 'Archive', 'overwrite', undefined, '')
  expect(storage.renameDriveEntry).toHaveBeenNthCalledWith(
    2,
    'Documents',
    'Archive',
    'overwrite',
    {
      revision: 'revision-1',
      choices: {
        'Archive/sub/skip.txt': null,
        'Archive/sub/server.txt': 'server',
        'Archive/sub/local.txt': 'local',
        'Archive/sub/both.txt': 'both',
      },
    },
    '',
  )
  await expect
    .poll(() => DBState.db.serverDriveShortcuts)
    .toEqual(['Documents', 'Archive/sub', 'Archive/renamed-deep', 'Documents-old'])
  expect(document.querySelector('main')?.textContent).toContain('Archive')
  expect(notifyError).not.toHaveBeenCalled()
})

it('leaves the source in place and does not retry a folder merge after comparison is cancelled', async () => {
  const existing = { ...folder, name: 'Archive', path: 'Archive' }
  rootEntries = [{ ...folder }, existing]
  button(language.serverDrive.refresh).click()
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('Archive')
  const conflicts = [
    {
      path: 'Archive/report.txt',
      existing: { ...file, name: 'report.txt', path: 'Archive/report.txt' },
      incoming: { ...file, name: 'report.txt', path: 'Documents/report.txt' },
    },
  ]
  storage.renameDriveEntry.mockRejectedValueOnce({
    status: 409,
    code: apiErrorCodes.DRIVE_MERGE_CONFLICT,
    details: { revision: 'revision-1', conflicts },
  })
  chooseConflictComparison.mockRejectedValueOnce(new SaveConflictCancelledError())
  await contextMenu('Documents')
  menuItem(language.serverDrive.rename).click()
  await tick()
  await submitName('Archive')
  await expect.poll(() => document.querySelector('[role="alertdialog"]')).not.toBeNull()
  button(language.yes, folderMergeDialog('Archive')).click()
  await expect.poll(() => chooseConflictComparison).toHaveBeenCalledOnce()
  await expect.poll(() => document.querySelector('[role="alertdialog"]')).toBeNull()
  expect(storage.renameDriveEntry).toHaveBeenCalledExactlyOnceWith('Documents', 'Archive', 'overwrite', undefined, '')
  expect(rootEntries.map(item => item.path)).toEqual(['Documents', 'Archive'])
  expect(document.querySelector(`input[aria-label="${language.name}"]`)).not.toBeNull()
  expect(notifyError).not.toHaveBeenCalled()
})

it('shows a fresh merge plan after a stale revision before retrying', async () => {
  const existing = { ...folder, name: 'Archive', path: 'Archive' }
  rootEntries = [{ ...folder }, existing]
  button(language.serverDrive.refresh).click()
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('Archive')
  const plan = (revision: string, name: string) => ({
    revision,
    conflicts: [
      {
        path: `Archive/${name}.txt`,
        existing: { ...file, name: `${name}.txt`, path: `Archive/${name}.txt` },
        incoming: { ...file, name: `${name}.txt`, path: `Documents/${name}.txt` },
      },
    ],
  })
  const firstPlan = plan('revision-1', 'first')
  const freshPlan = plan('revision-2', 'fresh')
  storage.renameDriveEntry.mockRejectedValueOnce({
    status: 409,
    code: apiErrorCodes.DRIVE_MERGE_CONFLICT,
    details: firstPlan,
  })
  storage.renameDriveEntry.mockRejectedValueOnce({
    status: 409,
    code: apiErrorCodes.DRIVE_MERGE_CONFLICT,
    details: freshPlan,
  })
  storage.renameDriveEntry.mockResolvedValueOnce(renameResult(existing, []))
  chooseConflictComparison.mockResolvedValueOnce(['server']).mockResolvedValueOnce(['local'])
  await contextMenu('Documents')
  menuItem(language.serverDrive.rename).click()
  await tick()
  await submitName('Archive')
  await expect.poll(() => document.querySelector('[role="alertdialog"]')).not.toBeNull()
  button(language.yes, folderMergeDialog('Archive')).click()
  await expect.poll(() => chooseConflictComparison).toHaveBeenCalledTimes(2)
  expect(chooseConflictComparison.mock.calls[0][0].items[0].label).toBe('Archive/first.txt')
  expect(chooseConflictComparison.mock.calls[1][0].items[0].label).toBe('Archive/fresh.txt')
  await expect.poll(() => storage.renameDriveEntry).toHaveBeenCalledTimes(3)
  expect(storage.renameDriveEntry).toHaveBeenNthCalledWith(1, 'Documents', 'Archive', 'overwrite', undefined, '')
  expect(storage.renameDriveEntry).toHaveBeenNthCalledWith(
    2,
    'Documents',
    'Archive',
    'overwrite',
    {
      revision: 'revision-1',
      choices: { 'Archive/first.txt': 'server' },
    },
    '',
  )
  expect(storage.renameDriveEntry).toHaveBeenNthCalledWith(
    3,
    'Documents',
    'Archive',
    'overwrite',
    {
      revision: 'revision-2',
      choices: { 'Archive/fresh.txt': 'local' },
    },
    '',
  )
  expect(notifyError).not.toHaveBeenCalled()
})

it('moves every selected file dropped on a grid folder, even when its later click changes selection', async () => {
  const target = { ...folder, name: 'Target', path: 'Documents/Target' }
  const alpha = { ...file, name: 'alpha.txt', path: 'Documents/alpha.txt' }
  const beta = { ...file, name: 'beta.txt', path: 'Documents/beta.txt' }
  files = [{ ...file }, target, alpha, beta]
  await openDocuments()
  entry('alpha.txt').click()
  entry('beta.txt').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
  await tick()
  const transfer = dispatchDrag(entry('alpha.txt'), 'dragstart').dataTransfer
  entry('alpha.txt').click()
  await tick()
  expect(entry('alpha.txt').getAttribute('aria-pressed')).toBe('true')
  expect(entry('beta.txt').getAttribute('aria-pressed')).toBe('false')
  dispatchDrag(entry('Target'), 'dragover', transfer)
  await tick()
  expect(entry('Target').getAttribute('data-selected')).toBe('true')
  dispatchDrag(entry('Target'), 'drop', transfer)
  await expect.poll(() => storage.renameDriveEntry).toHaveBeenCalledTimes(2)
  expect(storage.renameDriveEntry).toHaveBeenNthCalledWith(
    1,
    'Documents/alpha.txt',
    'alpha.txt',
    'error',
    undefined,
    'Documents/Target',
  )
  expect(storage.renameDriveEntry).toHaveBeenNthCalledWith(
    2,
    'Documents/beta.txt',
    'beta.txt',
    'error',
    undefined,
    'Documents/Target',
  )
  await expect.poll(() => document.querySelector('[data-drive-entry="Documents/alpha.txt"]')).toBeNull()
  expect(document.querySelector('[data-drive-entry="Documents/beta.txt"]')).toBeNull()
  expect(notifyError).not.toHaveBeenCalled()
})

it('moves an unselected folder by its returned path mappings and remaps nested shortcuts', async () => {
  const incoming = { ...folder, name: 'Incoming', path: 'Documents/Incoming' }
  const target = { ...folder, name: 'Target', path: 'Documents/Target' }
  const nested = { ...folder, name: 'Nested', path: 'Documents/Incoming/Nested' }
  files = [{ ...file }, incoming, target, nested]
  DBState.db.serverDriveShortcuts = ['Documents/Incoming', 'Documents/Incoming/Nested', 'Documents/Incoming-old']
  await openDocuments()
  const transfer = dispatchDrag(entry('Incoming'), 'dragstart').dataTransfer
  dispatchDrag(entry('Target'), 'dragover', transfer)
  dispatchDrag(entry('Target'), 'drop', transfer)
  await expect.poll(() => storage.renameDriveEntry).toHaveBeenCalledOnce()
  expect(storage.renameDriveEntry).toHaveBeenCalledExactlyOnceWith(
    'Documents/Incoming',
    'Incoming',
    'error',
    undefined,
    'Documents/Target',
  )
  await expect
    .poll(() => DBState.db.serverDriveShortcuts)
    .toEqual(['Documents/Target/Incoming', 'Documents/Target/Incoming/Nested', 'Documents/Incoming-old'])
  expect(document.querySelector('[data-drive-entry="Documents/Incoming"]')).toBeNull()
  expect(notifyError).not.toHaveBeenCalled()
})

it('confirms moving to trash and removes shortcuts only after deletion succeeds', async () => {
  DBState.db.serverDriveShortcuts = ['Documents', 'Documents/subfolder', 'Photos']
  await contextMenu('Documents')
  menuItem(language.serverDrive.moveToTrash).click()
  await tick()
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('Documents')
  button(language.cancel).click()
  await tick()
  expect(storage.deleteDriveEntry).not.toHaveBeenCalled()
  await contextMenu('Documents')
  menuItem(language.serverDrive.moveToTrash).click()
  await tick()
  button(language.serverDrive.moveToTrash, document.querySelector('[role="alertdialog"]')!).click()
  await expect.poll(() => storage.deleteDriveEntry).toHaveBeenCalledWith('Documents')
  await expect.poll(() => DBState.db.serverDriveShortcuts).toEqual(['Photos'])
})

it('restores, downloads and permanently deletes trash entries, and leaves the trash from its icon', async () => {
  const trashed = (name: string) => ({ ...file, name, path: `${trashPath}/${name}` })
  trashEntries = [trashed('report.txt'), trashed('old.txt')]
  storage.restoreDriveTrashEntry.mockImplementation(async (path: string) => {
    trashEntries = trashEntries.filter(entry => entry.path !== path)
  })
  storage.deleteDriveTrashEntry.mockImplementation(async (path: string) => {
    trashEntries = trashEntries.filter(entry => entry.path !== path)
  })
  await openDocuments()
  button(language.trash).click()
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('old.txt')
  await expect.poll(() => entry('old.txt').disabled).toBe(false)
  const address = document.querySelector(`nav[aria-label="${language.serverDrive.path}"]`)!
  expect(address.textContent).not.toContain(trashPath)
  await contextMenu('report.txt')
  menuItem(language.download).click()
  await expect.poll(() => storage.downloadDriveFile).toHaveBeenCalledWith(`${trashPath}/report.txt`)
  await tick()
  await contextMenu('report.txt')
  menuItem(language.serverDrive.restoreFromTrash).click()
  await expect.poll(() => storage.restoreDriveTrashEntry).toHaveBeenCalledWith(`${trashPath}/report.txt`)
  await expect.poll(() => document.querySelector('main')?.textContent).not.toContain('report.txt')
  await tick()
  await contextMenu('old.txt')
  menuItem(language.deletePermanently).click()
  await tick()
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('old.txt')
  button(language.confirm, document.querySelector('[role="alertdialog"]')!).click()
  await tick()
  expect(storage.deleteDriveTrashEntry).not.toHaveBeenCalled()
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('old.txt')
  button(language.deletePermanently, document.querySelector('[role="alertdialog"]')!).click()
  await expect.poll(() => storage.deleteDriveTrashEntry).toHaveBeenCalledWith(`${trashPath}/old.txt`)
  expect(storage.deleteDriveEntry).not.toHaveBeenCalled()
  const railTrash = button(
    language.trash,
    document.querySelector(`[role="navigation"][aria-label="${language.serverDrive.shortcuts}"]`)!,
  )
  await expect.poll(() => railTrash.disabled).toBe(false)
  railTrash.click()
  await expect.poll(() => storage.listDrive).toHaveBeenLastCalledWith('Documents', expect.anything())
})

it('browses the drive trash and only empties it after confirmation', async () => {
  trashEntries = [{ ...file, path: `${trashPath}/report.txt` }]
  button(language.trash).click()
  await expect.poll(() => document.querySelector('main')?.textContent).toContain('report.txt')
  expect(button(language.serverDrive.upload).disabled).toBe(true)
  button(language.emptyTrash).click()
  await tick()
  button(language.confirm, document.querySelector('[role="alertdialog"]')!).click()
  await tick()
  button(language.cancel).click()
  await tick()
  expect(storage.emptyDriveTrash).not.toHaveBeenCalled()
  button(language.emptyTrash).click()
  await tick()
  button(language.confirm, document.querySelector('[role="alertdialog"]')!).click()
  await tick()
  expect(storage.emptyDriveTrash).not.toHaveBeenCalled()
  button(language.emptyTrash, document.querySelector('[role="alertdialog"]')!).click()
  await expect.poll(() => storage.emptyDriveTrash).toHaveBeenCalledOnce()
  await expect.poll(() => document.querySelector('main')?.textContent).toContain(language.trashEmpty)
  expect(document.querySelector('main')?.textContent).not.toContain(language.noSearchResultsDesc)
  expect(button(language.emptyTrash).disabled).toBe(true)
  expect(storage.deleteDriveEntry).not.toHaveBeenCalled()
})

it.each(['overwrite', 'cancel'] as const)('asks before uploading a duplicate and honors %s', async choice => {
  await openDocuments()
  chooseUpload()
  await expect.poll(() => document.querySelector('[role="alertdialog"]')).not.toBeNull()
  expect(storage.uploadDriveFile).not.toHaveBeenCalled()
  const label = choice === 'overwrite' ? language.serverDrive.overwrite : language.cancel
  button(label, document.querySelector('[role="alertdialog"]')!).click()
  await expect.poll(() => document.querySelector('[role="status"]')).toBeNull()
  expect(document.querySelector('[role="alertdialog"]')).toBeNull()
  if (choice === 'cancel') expect(storage.uploadDriveFile).not.toHaveBeenCalled()
  else {
    expect(storage.uploadDriveFile).toHaveBeenCalledWith('Documents', expect.any(File), expect.any(AbortSignal), choice)
    expect(document.querySelector('main')?.textContent).toContain('report.txt')
  }
  expect(notifyError).not.toHaveBeenCalled()
})

it('aborts an in-flight upload when the explorer closes', async () => {
  storage.uploadDriveFile.mockImplementation(
    (_path, _file, signal: AbortSignal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }),
  )
  chooseUpload('new.txt')
  await expect.poll(() => document.querySelector('[role="status"]')?.textContent).toContain('new.txt')
  await unmount(component)
  component = undefined
  expect(storage.uploadDriveFile.mock.calls[0][2].aborted).toBe(true)
  expect(notifyError).not.toHaveBeenCalled()
})
