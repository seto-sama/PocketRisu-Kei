import path from 'node:path'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

const BACKUP_NOTES_FILENAME = '.risu-backup-notes.json'
const BACKUP_NOTE_MAX_LENGTH = 200

function normalizeBackupNote(value) {
  return typeof value === 'string' ? value.trim().slice(0, BACKUP_NOTE_MAX_LENGTH) : ''
}

function readBackupNotes(directory) {
  try {
    return JSON.parse(readFileSync(path.join(directory, BACKUP_NOTES_FILENAME), 'utf-8')).notes ?? {}
  } catch {
    return {}
  }
}

function getBackupNote(notes, kind, id) {
  return notes[`${kind}:${id}`] ?? ''
}

function setBackupNote(directory, kind, id, value) {
  const notes = readBackupNotes(directory)
  const note = normalizeBackupNote(value)
  if (note) notes[`${kind}:${id}`] = note
  else delete notes[`${kind}:${id}`]
  mkdirSync(directory, { recursive: true })
  const target = path.join(directory, BACKUP_NOTES_FILENAME)
  writeFileSync(`${target}.tmp`, JSON.stringify({ version: 1, notes }, null, 2) + '\n', 'utf-8')
  renameSync(`${target}.tmp`, target)
  return note
}

function deleteBackupNote(directory, kind, id) {
  if (getBackupNote(readBackupNotes(directory), kind, id)) setBackupNote(directory, kind, id, '')
}

export { deleteBackupNote, getBackupNote, normalizeBackupNote, readBackupNotes, setBackupNote }
