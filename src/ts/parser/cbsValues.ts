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
    if (!main) {
        return ''
    }
    if (main.startsWith(':')) {
        main = main.substring(1)
    }
    if (main.length > 300) {
        return ''
    }
    return main
        .replace(/YYYY/g, date.getFullYear().toString())
        .replace(/YY/g, date.getFullYear().toString().substring(2))
        .replace(/MMMM/g, Intl.DateTimeFormat('en', { month: 'long' }).format(date))
        .replace(/MMM/g, Intl.DateTimeFormat('en', { month: 'short' }).format(date))
        .replace(/MM/g, (date.getMonth() + 1).toString().padStart(2, '0'))
        .replace(
            /DDDD/g,
            Math.floor(
                (date.getTime() - new Date(date.getFullYear(), 0, 0).getTime()) / (1000 * 60 * 60 * 24),
            ).toString(),
        )
        .replace(/DD/g, date.getDate().toString().padStart(2, '0'))
        .replace(/dddd/g, Intl.DateTimeFormat('en', { weekday: 'long' }).format(date))
        .replace(/ddd/g, Intl.DateTimeFormat('en', { weekday: 'short' }).format(date))
        .replace(/HH/g, date.getHours().toString().padStart(2, '0'))
        .replace(/hh/g, (date.getHours() % 12 || 12).toString().padStart(2, '0'))
        .replace(/mm/g, date.getMinutes().toString().padStart(2, '0'))
        .replace(/ss/g, date.getSeconds().toString().padStart(2, '0'))
        .replace(/X/g, Math.floor(date.getTime() / 1000).toString())
        .replace(/x/g, date.getTime().toString())
        .replace(/A/g, date.getHours() >= 12 ? 'PM' : 'AM')
}

export function parseArray(p1: string): unknown[] {
    try {
        const arr = JSON.parse(p1)
        if (Array.isArray(arr)) {
            return arr
        }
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
            if (typeof f === 'string') {
                return f.replace(/::/g, '\\u003A\\u003A')
            }
            return f
        }),
    )
}
