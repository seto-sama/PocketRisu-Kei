import { formatTimestamp } from '../../util/dateTime'
import { bytesToBase64 } from '../../util/bytes'
import { sha256Hex } from '../../hash'
import { isDebugEnabled } from 'src/ts/debug'
import { MCPClientLike, textResult, tool } from './internalmcp'
import type { MCPTool, RPCToolCallContent } from './mcplib'

const directoryUnavailable = () =>
  textResult('No directory available. Directory selection may have been cancelled or failed.')
const directoryNotSelected = () => textResult('No directory selected. Use fs_select_directory first.')

export class FileSystemClient extends MCPClientLike {
  private directoryHandle: FileSystemDirectoryHandle | null = null
  constructor() {
    super('File System Access MCP', 'Provides file system access using the File System Access API')
  }
  async checkHandshake() {
    if (this.directoryHandle) return this.serverInfo
    if (!('showDirectoryPicker' in window)) {
      throw new Error(
        'File System Access API is not supported in this browser. Please use a compatible browser like Chrome or Edge.',
      )
    }
    try {
      this.directoryHandle = await window.showDirectoryPicker()
      if (!this.directoryHandle) throw new Error('Directory selection was cancelled or failed.')
      if (isDebugEnabled()) console.debug(`FileSystemClient: Selected directory: ${this.directoryHandle.name}`)
    } catch (error) {
      throw new Error('Directory selection cancelled or failed. Please try again.', { cause: error })
    }
    return this.serverInfo
  }
  async getToolList(): Promise<MCPTool[]> {
    const filePath = { type: 'string', description: 'Path to the file relative to selected directory' }
    const transferPaths = {
      source: { type: 'string', description: 'Source file path' },
      destination: { type: 'string', description: 'Destination file path' },
    }
    return [
      tool('fs_read_file', 'Read contents of a file (supports text files and images)', { path: filePath }, ['path']),
      tool(
        'fs_write_file',
        'Write contents to a file',
        { path: filePath, content: { type: 'string', description: 'Content to write to the file' } },
        ['path', 'content'],
      ),
      tool(
        'fs_list_directory',
        'List contents of a directory',
        {
          path: {
            type: 'string',
            description: 'Path to the directory relative to selected directory (empty for root)',
          },
        },
        [],
      ),
      tool(
        'fs_create_directory',
        'Create a new directory',
        {
          path: {
            type: 'string',
            description: 'Path to the directory to create relative to selected directory',
          },
        },
        ['path'],
      ),
      tool(
        'fs_delete_file',
        'Delete a file',
        { path: { type: 'string', description: 'Path to the file to delete relative to selected directory' } },
        ['path'],
      ),
      tool(
        'fs_search_files',
        'Search for files by name pattern or content',
        {
          pattern: {
            type: 'string',
            description: 'Search pattern (supports glob patterns like *.js, test*)',
          },
          content: { type: 'string', description: 'Search for files containing this text' },
          path: { type: 'string', description: 'Directory to search in (default: root)' },
          maxDepth: { type: 'number', description: 'Maximum depth to search (default: 10)' },
          caseSensitive: { type: 'boolean', description: 'Case sensitive search (default: false)' },
        },
        [],
      ),
      tool('fs_copy_file', 'Copy a file to another location', transferPaths, ['source', 'destination']),
      tool('fs_move_file', 'Move/rename a file', transferPaths, ['source', 'destination']),
      tool(
        'fs_get_file_info',
        'Get detailed information about a file',
        { path: { type: 'string', description: 'Path to the file' } },
        ['path'],
      ),
      tool(
        'fs_watch_directory',
        'Watch a directory for changes',
        { path: { type: 'string', description: 'Directory to watch (default: root)' } },
        [],
      ),
      tool(
        'fs_find_duplicates',
        'Find duplicate files by content or name',
        {
          path: { type: 'string', description: 'Directory to search in (default: root)' },
          byContent: {
            type: 'boolean',
            description: 'Compare by content hash (default: false, compares by name)',
          },
        },
        [],
      ),
      tool(
        'fs_tree_view',
        'Get a tree view of the directory structure',
        {
          path: { type: 'string', description: 'Root path for tree view (default: root)' },
          maxDepth: { type: 'number', description: 'Maximum depth to display (default: 5)' },
          showHidden: { type: 'boolean', description: 'Show hidden files (default: false)' },
        },
        [],
      ),
    ]
  }
  async callTool(
    toolName: string,
    args: {
      path?: string
      content?: string
      source?: string
      destination?: string
      pattern?: string
      byContent?: boolean
      maxDepth?: number
      showHidden?: boolean
      caseSensitive?: boolean
    },
  ): Promise<RPCToolCallContent[]> {
    try {
      switch (toolName) {
        case 'fs_read_file':
          return await this.readFile(args.path)
        case 'fs_write_file':
          return await this.writeFile(args.path, args.content)
        case 'fs_list_directory':
          return await this.listDirectory(args.path || '')
        case 'fs_create_directory':
          return await this.createDirectory(args.path)
        case 'fs_delete_file':
          return await this.deleteFile(args.path)
        case 'fs_search_files':
          return await this.searchFiles(args)
        case 'fs_copy_file':
          return await this.copyFile(args.source, args.destination)
        case 'fs_move_file':
          return await this.moveFile(args.source, args.destination)
        case 'fs_get_file_info':
          return await this.getFileInfo(args.path)
        case 'fs_find_duplicates':
          return await this.findDuplicates(args.path || '', args.byContent || false)
        case 'fs_tree_view':
          return await this.getTreeView(args.path || '', args.maxDepth || 5, args.showHidden || false)
        default:
          return textResult(`Unknown tool: ${toolName}`)
      }
    } catch (error) {
      return textResult(`Error: ${error.message}`)
    }
  }
  private async readFile(path: string): Promise<RPCToolCallContent[]> {
    if (!this.directoryHandle) return directoryUnavailable()
    const fileHandle = await this.getFileHandle(path)
    const file = await fileHandle.getFile()
    if (file.size === 0) return textResult('File is empty')
    try {
      if (file.type.toLowerCase().startsWith('image/') || /\.(jpe?g|png|gif|bmp|webp|svg|ico)$/i.test(file.name)) {
        const bytes = new Uint8Array(await file.slice(0, 5 * 1024 * 1024).arrayBuffer())
        return [{ type: 'image', data: bytesToBase64(bytes), mimeType: file.type || 'application/octet-stream' }]
      }
      const slice = file.slice(0, 100000)
      const prefix =
        slice.size < file.size ? `Content truncated (showing ${slice.size} of ${file.size} remaining bytes)\n\n` : ''
      return textResult(prefix + (await slice.text()))
    } catch (error) {
      return textResult(`Error reading file: ${error.message}. Only text/code files and images are supported.`)
    }
  }
  private async writeFile(path: string, content: string): Promise<RPCToolCallContent[]> {
    if (!this.directoryHandle) return directoryNotSelected()
    const fileHandle = await this.getFileHandle(path, true)
    const writable = await fileHandle.createWritable()
    await writable.write(content)
    await writable.close()
    return textResult(`Successfully wrote ${content.length} characters to ${path}`)
  }
  private async listDirectory(path: string): Promise<RPCToolCallContent[]> {
    if (!this.directoryHandle) return directoryNotSelected()
    const dirHandle = path ? await this.getDirectoryHandle(path) : this.directoryHandle
    const entries: string[] = []
    for await (const [name, handle] of dirHandle.entries()) {
      const type = handle.kind === 'directory' ? '[DIR]' : '[FILE]'
      entries.push(`${type} ${name}`)
    }
    return textResult(entries.length > 0 ? entries.join('\n') : 'Directory is empty')
  }
  private async createDirectory(path: string): Promise<RPCToolCallContent[]> {
    if (!this.directoryHandle) return directoryNotSelected()
    await this.getDirectoryHandle(path, true)
    return textResult(`Successfully created directory: ${path}`)
  }
  private async deleteFile(path: string): Promise<RPCToolCallContent[]> {
    if (!this.directoryHandle) return directoryNotSelected()
    const { directory, name } = await this.fileLocation(path)
    await directory.removeEntry(name)
    return textResult(`Successfully deleted: ${path}`)
  }
  private async getFileHandle(path: string, create = false): Promise<FileSystemFileHandle> {
    const { directory, name } = await this.fileLocation(path, create)
    return directory.getFileHandle(name, { create })
  }
  private async fileLocation(path: string, create = false) {
    const parts = path.split('/').filter(Boolean)
    const name = parts.pop()!
    return { directory: await this.getDirectoryHandle(parts.join('/'), create), name }
  }
  private async getDirectoryHandle(path: string, create = false): Promise<FileSystemDirectoryHandle> {
    const pathParts = path.split('/').filter(part => part.length > 0)
    let currentDir = this.directoryHandle!
    for (const part of pathParts) {
      currentDir = await currentDir.getDirectoryHandle(part, { create })
    }
    return currentDir
  }
  private async searchFiles(args: {
    pattern?: string
    content?: string
    path?: string
    maxDepth?: number
    caseSensitive?: boolean
  }): Promise<RPCToolCallContent[]> {
    if (!this.directoryHandle) return directoryUnavailable()
    const searchPath = args.path || ''
    const maxDepth = args.maxDepth || 10
    const caseSensitive = args.caseSensitive || false
    const results: string[] = []
    const searchDir = searchPath ? await this.getDirectoryHandle(searchPath) : this.directoryHandle
    await this.searchInDirectory(searchDir, args.pattern, args.content, '', maxDepth, caseSensitive, results)
    return textResult(
      results.length > 0 ? `Found ${results.length} matches:\n${results.join('\n')}` : 'No matches found',
    )
  }
  private async searchInDirectory(
    dirHandle: FileSystemDirectoryHandle,
    pattern?: string,
    content?: string,
    currentPath: string = '',
    maxDepth: number = 10,
    caseSensitive: boolean = false,
    results: string[] = [],
  ): Promise<void> {
    if (maxDepth <= 0) return
    for await (const [name, handle] of dirHandle.entries()) {
      const fullPath = currentPath ? `${currentPath}/${name}` : name
      if (handle.kind === 'file') {
        let matches = false
        if (pattern) {
          const regex = this.globToRegex(pattern, caseSensitive)
          matches = regex.test(name)
        }
        if (!matches && content) {
          try {
            const file = await handle.getFile()
            const text = await file.text()
            const searchText = caseSensitive ? text : text.toLowerCase()
            const searchContent = caseSensitive ? content : content.toLowerCase()
            matches = searchText.includes(searchContent)
          } catch {
            // Unreadable files don't abort the search.
          }
        }
        if (matches || (!pattern && !content)) results.push(fullPath)
      } else if (handle.kind === 'directory') {
        await this.searchInDirectory(handle, pattern, content, fullPath, maxDepth - 1, caseSensitive, results)
      }
    }
  }
  private globToRegex(pattern: string, caseSensitive: boolean): RegExp {
    const escaped = pattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')
    const flags = caseSensitive ? '' : 'i'
    return new RegExp(`^${escaped}$`, flags)
  }
  private async copyFile(source: string, destination: string): Promise<RPCToolCallContent[]> {
    if (!this.directoryHandle) return directoryUnavailable()
    const sourceHandle = await this.getFileHandle(source)
    const file = await sourceHandle.getFile()
    const content = await file.arrayBuffer()
    const destHandle = await this.getFileHandle(destination, true)
    const writable = await destHandle.createWritable()
    await writable.write(content)
    await writable.close()
    return textResult(`Successfully copied ${source} to ${destination}`)
  }
  private async moveFile(source: string, destination: string): Promise<RPCToolCallContent[]> {
    if (!this.directoryHandle) return directoryUnavailable()
    await this.copyFile(source, destination)
    await this.deleteFile(source)
    return textResult(`Successfully moved ${source} to ${destination}`)
  }
  private async getFileInfo(path: string): Promise<RPCToolCallContent[]> {
    if (!this.directoryHandle) return directoryUnavailable()
    try {
      const fileHandle = await this.getFileHandle(path)
      const file = await fileHandle.getFile()
      const info = [
        `File: ${path}`,
        `Name: ${file.name}`,
        `Size: ${this.formatBytes(file.size)}`,
        `Type: ${file.type || 'Unknown'}`,
        `Last Modified: ${formatTimestamp(file.lastModified)}`,
      ]
      return textResult(info.join('\n'))
    } catch {
      try {
        const dirHandle = await this.getDirectoryHandle(path)
        let fileCount = 0
        let dirCount = 0
        for await (const [, handle] of dirHandle.entries()) {
          if (handle.kind === 'file') fileCount++
          else dirCount++
        }
        const info = [`Directory: ${path}`, `Files: ${fileCount}`, `Subdirectories: ${dirCount}`]
        return textResult(info.join('\n'))
      } catch {
        return textResult(`Path not found: ${path}`)
      }
    }
  }
  private formatBytes(bytes: number): string {
    if (bytes === 0) return '0 Bytes'
    const k = 1024
    const sizes = ['Bytes', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
  }
  private async findDuplicates(path: string, byContent: boolean): Promise<RPCToolCallContent[]> {
    if (!this.directoryHandle) return directoryUnavailable()
    const searchDir = path ? await this.getDirectoryHandle(path) : this.directoryHandle
    const groups = new Map<string, string[]>()
    async function collect(dir: FileSystemDirectoryHandle, prefix: string) {
      for await (const [name, handle] of dir.entries()) {
        const path = prefix + name
        if (handle.kind === 'directory') {
          await collect(handle, path + '/')
          continue
        }
        let key = name
        if (byContent) {
          try {
            key = await sha256Hex(new Uint8Array(await (await handle.getFile()).arrayBuffer()))
          } catch {
            continue
          }
        }
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key)!.push(path)
      }
    }
    await collect(searchDir, '')
    const duplicates: string[] = []
    for (const [key, paths] of groups) {
      if (paths.length < 2) continue
      const label = byContent ? 'content' : `name "${key}"`
      duplicates.push(`Duplicate ${label} (${paths.length} files):`)
      for (const path of paths) duplicates.push(`  ${path}`)
      duplicates.push('')
    }
    return textResult(duplicates.join('\n') || `No duplicate files found by ${byContent ? 'content' : 'name'}`)
  }
  private async getTreeView(path: string, maxDepth: number, showHidden: boolean): Promise<RPCToolCallContent[]> {
    if (!this.directoryHandle) return directoryUnavailable()
    const searchDir = path ? await this.getDirectoryHandle(path) : this.directoryHandle
    const tree: string[] = []
    await this.buildTree(searchDir, '', maxDepth, showHidden, tree)
    return textResult(tree.length > 0 ? tree.join('\n') : 'Empty directory')
  }
  private async buildTree(
    dirHandle: FileSystemDirectoryHandle,
    prefix: string,
    maxDepth: number,
    showHidden: boolean,
    tree: string[],
  ): Promise<void> {
    if (maxDepth <= 0) return
    const entries: [string, FileSystemHandle][] = []
    for await (const entry of dirHandle.entries()) {
      entries.push(entry)
    }
    const filteredEntries = showHidden ? entries : entries.filter(([name]) => !name.startsWith('.'))
    filteredEntries.sort(([nameA, handleA], [nameB, handleB]) => {
      if (handleA.kind !== handleB.kind) return handleA.kind === 'directory' ? -1 : 1
      return nameA.localeCompare(nameB)
    })
    for (let i = 0; i < filteredEntries.length; i++) {
      const [name, handle] = filteredEntries[i]
      const isLast = i === filteredEntries.length - 1
      const connector = isLast ? '└── ' : '├── '
      const icon = handle.kind === 'directory' ? '📁 ' : '📄 '
      tree.push(`${prefix}${connector}${icon}${name}`)
      if (handle.kind === 'directory') {
        const newPrefix = prefix + (isLast ? '    ' : '│   ')
        await this.buildTree(handle as FileSystemDirectoryHandle, newPrefix, maxDepth - 1, showHidden, tree)
      }
    }
  }
}
