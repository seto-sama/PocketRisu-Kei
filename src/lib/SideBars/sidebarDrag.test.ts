// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import type { folder } from 'src/ts/storage/database.svelte'
import { applySidebarDrop, findSidebarDropTarget, readSidebarOrderFromDom, type SidebarOrder } from './sidebarDrag'

function addItem(container: HTMLElement, id: string, kind: 'character' | 'folder', top = 0) {
  const item = document.createElement('div')
  item.dataset.sidebarOrderKey = id
  item.dataset.sidebarKind = kind
  const avatar = document.createElement('div')
  avatar.className = 'avatar'
  const rect = () => ({
    left: 10,
    right: 66,
    top,
    bottom: top + 56,
    width: 56,
    height: 56,
    x: 10,
    y: top,
    toJSON: () => ({}),
  })
  avatar.getBoundingClientRect = rect
  item.getBoundingClientRect = rect
  item.appendChild(avatar)
  container.appendChild(item)
  return item
}

function folderItem(id: string, data: string[]): folder {
  return { id, data, name: id, color: '' }
}

const newFolder = () => ({ id: 'new-folder', name: 'Folder', color: '' })

describe('findSidebarDropTarget', () => {
  it('finds character merges and folder appends through the same target pipeline', () => {
    const container = document.createElement('div')
    addItem(container, 'source', 'character', 0)
    addItem(container, 'character', 'character', 80)
    addItem(container, 'folder', 'folder', 160)
    expect(findSidebarDropTarget(container, 'source', 38, 108)).toEqual({ kind: 'merge', id: 'character' })
    expect(findSidebarDropTarget(container, 'source', 38, 188)).toEqual({ kind: 'folder', id: 'folder' })
  })
})

describe('applySidebarDrop', () => {
  it('creates a folder without mutating the current order', () => {
    const current: SidebarOrder = ['source', 'target', folderItem('existing', ['inside'])]
    const next = applySidebarDrop(current, 'source', { kind: 'merge', id: 'target' }, newFolder)
    expect(next).toEqual([
      { id: 'new-folder', name: 'Folder', color: '', data: ['source', 'target'] },
      folderItem('existing', ['inside']),
    ])
    expect(current).toEqual(['source', 'target', folderItem('existing', ['inside'])])
  })

  it('can merge a character out of an existing folder', () => {
    const current: SidebarOrder = [folderItem('source-folder', ['source', 'sibling']), 'target']
    const next = applySidebarDrop(current, 'source', { kind: 'merge', id: 'target' }, newFolder)
    expect(next).toEqual([
      folderItem('source-folder', ['sibling']),
      { id: 'new-folder', name: 'Folder', color: '', data: ['source', 'target'] },
    ])
  })
})

describe('readSidebarOrderFromDom', () => {
  it('preserves hidden root and folder slots when visible characters move between them', () => {
    const root = document.createElement('div')
    addItem(root, 'folder-visible', 'character')
    const folderElement = addItem(root, 'folder', 'folder')
    const folderList = document.createElement('div')
    folderList.dataset.risuSortableList = ''
    folderList.dataset.sortableContainerKey = 'folder'
    addItem(folderList, 'root-visible', 'character')
    folderElement.appendChild(folderList)
    const current: SidebarOrder = [
      'root-hidden',
      'root-visible',
      folderItem('folder', ['folder-hidden', 'folder-visible']),
    ]
    expect(readSidebarOrderFromDom(root, current, new Set(['root-hidden', 'folder-hidden']))).toEqual([
      'root-hidden',
      'folder-visible',
      folderItem('folder', ['folder-hidden', 'root-visible']),
    ])
  })

  it('keeps hidden characters exactly once in a closed folder', () => {
    const root = document.createElement('div')
    addItem(root, 'folder', 'folder')
    const current = [folderItem('folder', ['hidden', 'visible'])]
    expect(readSidebarOrderFromDom(root, current, new Set(['hidden']))).toEqual(current)
  })

  it('reads root and open-folder order while preserving folder metadata', () => {
    const root = document.createElement('div')
    const folderElement = addItem(root, 'folder', 'folder')
    addItem(root, 'root-character', 'character')
    const folderList = document.createElement('div')
    folderList.dataset.risuSortableList = ''
    folderList.dataset.sortableContainerKey = 'folder'
    addItem(folderList, 'second', 'character')
    addItem(folderList, 'first', 'character')
    folderElement.appendChild(folderList)
    const current: SidebarOrder = ['root-character', { ...folderItem('folder', ['first', 'second']), localOnly: true }]
    expect(readSidebarOrderFromDom(root, current)).toEqual([
      { ...folderItem('folder', ['second', 'first']), localOnly: true },
      'root-character',
    ])
    expect(current[1]).toEqual({ ...folderItem('folder', ['first', 'second']), localOnly: true })
  })
})
