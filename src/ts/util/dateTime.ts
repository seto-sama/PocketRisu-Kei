import { getCurrentLocale } from 'src/lang'

/** Reuses an Intl formatter until the app language changes. */
function perLocale<T>(create: (locale: string) => T) {
  let locale: string
  let formatter: T
  return () => {
    const current = getCurrentLocale()
    if (current !== locale) {
      formatter = create(current)
      locale = current
    }
    return formatter
  }
}

export const getClock = perLocale(
  locale => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }),
)
export const getHourClock = perLocale(locale => new Intl.DateTimeFormat(locale, { hour: 'numeric', hour12: true }))
const getRelativeFormat = perLocale(locale => new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }))

const RELATIVE_UNITS: [unit: Intl.RelativeTimeFormatUnit, seconds: number][] = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
]

export function formatDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Imported chats and inlay metadata can carry invalid times, which Intl would throw on. */
export function formatTimestamp(ts: number): string {
  const d = new Date(ts)
  return Number.isNaN(d.getTime()) ? '—' : `${formatDate(d)} ${getClock().format(d)}`
}

export function formatRelative(ts: number): string {
  const seconds = (ts - Date.now()) / 1000
  if (Number.isNaN(seconds)) return '—'
  const [unit, size] = RELATIVE_UNITS.find(([, size]) => Math.abs(seconds) >= size) ?? ['second', 1]
  return getRelativeFormat().format(Math.trunc(seconds / size), unit)
}

/** The local `YYYY-MM-DDTHH:mm` value DateTimeInput reads and writes. */
export function toDateTimeInput(ts: number): string {
  const d = new Date(ts)
  return `${formatDate(d)}T${d.toTimeString().slice(0, 5)}`
}
