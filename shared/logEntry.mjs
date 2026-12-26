// Walk the cause chain so context survives when a caller logs the outer error instead of err.cause.
function formatError(error) {
  let out = error.stack || error.message || String(error)
  const seen = new Set([error])
  let cause = error.cause
  while (cause && !seen.has(cause)) {
    seen.add(cause)
    out += '\nCaused by: '
    if (!(cause instanceof Error)) return out + String(cause)
    out += cause.stack || cause.message || String(cause)
    cause = cause.cause
  }
  return out
}

function formatArg(arg) {
  if (arg instanceof Error) return formatError(arg)
  if (arg === null || arg === undefined) return String(arg)
  if (typeof arg === 'string') return arg
  try {
    return JSON.stringify(arg)
  } catch {
    return String(arg)
  }
}

/**
 * @param {unknown[]} args
 * @returns {{ message: string, description?: string }}
 */
export function formatLogArgs(args) {
  if (args.length === 0) return { message: '' }
  const [first, ...rest] = args
  if (rest.length > 0) return { message: formatArg(first), description: rest.map(formatArg).join(' ') }
  if (first instanceof Error) return { message: first.message || String(first), description: formatError(first) }
  return { message: formatArg(first) }
}
