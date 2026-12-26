const escapeReplacements = ['{', '}', '(', ')', '&lt;', '&gt;', ':', ';']

export function risuUnescape(text: string) {
  return text.replace(/[\uE9b8-\uE9bf]/g, f => {
    const index = f.charCodeAt(0) - 0xe9b8
    return escapeReplacements[index]
  })
}

export function risuEscape(text: string) {
  return text.replace(/[{}()]/g, f => {
    switch (f) {
      case '{':
        return '\uE9B8'
      case '}':
        return '\uE9B9'
      case '(':
        return '\uE9BA'
      default:
        return '\uE9BB'
    }
  })
}

export const dateTimeFormat = (main: string, time = 0) => {
  const date = time === 0 ? new Date() : new Date(time)
  if (!main) return ''
  if (main.startsWith(':')) main = main.substring(1)
  if (main.length > 300) return ''
  // Keeps the tag, like any other failed command.
  if (Number.isNaN(date.getTime())) throw new RangeError('Invalid date')
  const intl = (options: Intl.DateTimeFormatOptions) => Intl.DateTimeFormat('en', options).format(date)
  const pad = (value: number) => value.toString().padStart(2, '0')
  const tokens: Record<string, () => string | number> = {
    YYYY: () => date.getFullYear(),
    YY: () => date.getFullYear().toString().substring(2),
    MMMM: () => intl({ month: 'long' }),
    MMM: () => intl({ month: 'short' }),
    MM: () => pad(date.getMonth() + 1),
    DDDD: () => Math.floor((date.getTime() - new Date(date.getFullYear(), 0, 0).getTime()) / (1000 * 60 * 60 * 24)),
    DD: () => pad(date.getDate()),
    dddd: () => intl({ weekday: 'long' }),
    ddd: () => intl({ weekday: 'short' }),
    HH: () => pad(date.getHours()),
    hh: () => pad(date.getHours() % 12 || 12),
    mm: () => pad(date.getMinutes()),
    ss: () => pad(date.getSeconds()),
    X: () => Math.floor(date.getTime() / 1000),
    x: () => date.getTime(),
    A: () => (date.getHours() >= 12 ? 'PM' : 'AM'),
  }
  // One pass, so the A in an inserted "April" is not read as a token.
  return main.replace(/YYYY|YY|MMMM|MMM|MM|DDDD|DD|dddd|ddd|HH|hh|mm|ss|X|x|A/g, token => tokens[token]().toString())
}

export function parseArray(p1: string): unknown[] {
  try {
    const arr = JSON.parse(p1)
    if (Array.isArray(arr)) return arr
    return p1.split('§')
  } catch {
    return p1.split('§')
  }
}

export function parseDict(p1: string): { [key: string]: unknown } {
  try {
    return JSON.parse(p1)
  } catch {
    return {}
  }
}

export function makeArray(p1: unknown[]): string {
  return JSON.stringify(
    p1.map(f => {
      if (typeof f === 'string' && f.includes('::')) return f.replace(/::/g, '\\u003A\\u003A')
      return f
    }),
  )
}
