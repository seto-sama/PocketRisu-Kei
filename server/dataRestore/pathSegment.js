export function isInvalidPathSegment(name) {
  return (
    !name ||
    name.includes('\0') ||
    name.includes('\\') ||
    name.startsWith('/') ||
    name.includes('../') ||
    name.includes('/..') ||
    name === '.' ||
    name === '..'
  )
}
