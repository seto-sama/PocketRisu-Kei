// Reserved Drive root folder that privacy guard hides, together with the trash it may have fed.
export const DRIVE_PRIVATE_DIRECTORY = 'private'

/** @param {string} path */
export function isDrivePrivatePath(path) {
  return path.split('/')[0].toLowerCase() === DRIVE_PRIVATE_DIRECTORY
}

/** @param {string} parent @param {string} name */
export function drivePath(parent, name) {
  return parent ? `${parent}/${name}` : name
}

/** @param {string} path @param {string} folder */
export function isWithin(path, folder) {
  return path === folder || path.startsWith(folder + '/')
}

/** @param {{ type: string, name: string }} a @param {{ type: string, name: string }} b */
export function compareDriveEntries(a, b) {
  return (
    Number(b.type === 'directory') - Number(a.type === 'directory') ||
    a.name.localeCompare(b.name, undefined, { numeric: true })
  )
}
