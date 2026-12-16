import type { CBSRegistry } from '../cbs.ts'

export function registerMessageTimeCommands({
    registerFunction,
    getDatabase,
    makeArray,
    getSelectedCharID,
    getChatPage,
}: CBSRegistry) {
    registerFunction({
        name: 'messagetime',
        hint: "Returns the current message's local time, or a placeholder when unavailable.",
        callback: (str, matcherArg, _args, _vars) => {
            if (matcherArg.tokenizeAccurate) {
                return `00:00:00`
            }
            if (matcherArg.chatID === -1) {
                return '[Cannot get time]'
            }

            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            const chat = selchar.chats[getChatPage(selchar)]
            const message = chat.message[matcherArg.chatID]
            if (!message.time) {
                return '[Cannot get time, message was sent in older version]'
            }
            const date = new Date(message.time)
            return date.toLocaleTimeString()
        },
        alias: ['message_time'],
        description:
            'Returns the time when the current message was sent in local time format (HH:MM:SS). Returns "00:00:00" in tokenization mode or error messages for old/invalid messages.\n\nUsage:: {{messagetime}}',
    })

    registerFunction({
        name: 'messagedate',
        hint: "Returns the current message's local date, or a placeholder when unavailable.",
        callback: (str, matcherArg, _args, _vars) => {
            if (matcherArg.tokenizeAccurate) {
                return `00:00:00`
            }
            if (matcherArg.chatID === -1) {
                return '[Cannot get time]'
            }
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            const chat = selchar.chats[getChatPage(selchar)]
            const message = chat.message[matcherArg.chatID]
            if (!message.time) {
                return '[Cannot get time, message was sent in older version]'
            }
            const date = new Date(message.time)
            return date.toLocaleDateString()
        },
        alias: ['message_date'],
        description:
            'Returns the date when the current message was sent in local date format. Returns "00:00:00" in tokenization mode or error messages for old/invalid messages.\n\nUsage:: {{messagedate}}',
    })

    registerFunction({
        name: 'messageunixtimearray',
        hint: 'Returns message timestamps in milliseconds as a JSON array; missing times are zero.',
        callback: (_str, _matcherArg, _args, _vars) => {
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            const chat = selchar.chats[getChatPage(selchar)]
            return makeArray(
                chat.message.map(f => {
                    return `${f.time ?? 0}`
                }),
            )
        },
        alias: ['message_unixtime_array'],
        description:
            'Returns all message timestamps as a JSON array of unix timestamps (in milliseconds). Messages without timestamps show as 0.\n\nUsage:: {{messageunixtimearray}}',
    })

    registerFunction({
        name: 'unixtime',
        hint: 'Returns the current Unix timestamp in seconds.',
        callback: (_str, _matcherArg, _args, _vars) => {
            const now = new Date()
            return (now.getTime() / 1000).toFixed(0)
        },
        alias: [],
        description:
            'Returns the current unix timestamp in seconds as a string. Useful for time-based calculations and logging.\n\nUsage:: {{unixtime}}',
    })

    registerFunction({
        name: 'isotime',
        hint: 'Returns the current UTC time as hours, minutes, and seconds.',
        callback: (_str, _matcherArg, _args, _vars) => {
            const now = new Date()
            return `${now.getUTCHours()}:${now.getUTCMinutes()}:${now.getUTCSeconds()}`
        },
        alias: [],
        description:
            'Returns the current UTC time in HH:MM:SS format. Useful for timezone-independent time references.\n\nUsage:: {{isotime}}',
    })

    registerFunction({
        name: 'isodate',
        hint: 'Returns the current UTC date as year-month-day.',
        callback: (_str, _matcherArg, _args, _vars) => {
            const now = new Date()
            return `${now.getUTCFullYear()}-${now.getUTCMonth() + 1}-${now.getUTCDate()}`
        },
        alias: [],
        description:
            'Returns the current UTC date in YYYY-MM-DD format (month not zero-padded). Useful for timezone-independent date references.\n\nUsage:: {{isodate}}',
    })

    registerFunction({
        name: 'messageidleduration',
        hint: 'Returns the interval between the latest two user messages as HH:MM:SS.',
        callback: (str, matcherArg, _args, _vars) => {
            if (matcherArg.tokenizeAccurate) {
                return `00:00:00`
            }
            if (matcherArg.chatID === -1) {
                return '[Cannot get time]'
            }
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            const chat = selchar.chats[getChatPage(selchar)]

            let pointer = matcherArg.chatID
            let pointerMode: 'findLast' | 'findSecondLast' = 'findLast'
            let message: (typeof chat.message)[number]
            let previousMessage: typeof message
            while (pointer >= 0) {
                if (chat.message[pointer].role === 'user') {
                    if (pointerMode === 'findLast') {
                        message = chat.message[pointer]
                        pointerMode = 'findSecondLast'
                    } else {
                        previousMessage = chat.message[pointer]
                        break
                    }
                }
                pointer--
            }

            if (!message) {
                return '[No user message found]'
            }

            if (!previousMessage) {
                return '[No previous user message found]'
            }
            if (!message.time) {
                return '[Cannot get time, message was sent in older version]'
            }
            if (!previousMessage.time) {
                return '[Cannot get time, previous message was sent in older version]'
            }

            const duration = message.time - previousMessage.time
            let seconds = Math.floor(duration / 1000)
            let minutes = Math.floor(seconds / 60)
            const hours = Math.floor(minutes / 60)
            seconds = seconds % 60
            minutes = minutes % 60
            return (
                hours.toString() + ':' + minutes.toString().padStart(2, '0') + ':' + seconds.toString().padStart(2, '0')
            )
        },
        alias: ['message_idle_duration'],
        description:
            'Returns time duration between the current and previous user messages in HH:MM:SS format. Requires valid message times. Returns error messages if no messages found or timestamps missing.\n\nUsage:: {{messageidleduration}}',
    })

    registerFunction({
        name: 'idleduration',
        hint: 'Returns the time since the last chat message as HH:MM:SS.',
        callback: (str, matcherArg, _args, _vars) => {
            if (matcherArg.tokenizeAccurate) {
                return `00:00:00`
            }
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            const chat = selchar.chats[getChatPage(selchar)]
            const messages = chat.message
            if (messages.length === 0) {
                return `00:00:00`
            }

            const lastMessage = messages[messages.length - 1]

            if (!lastMessage.time) {
                return '[Cannot get time, message was sent in older version]'
            }

            const now = new Date()

            const duration = now.getTime() - lastMessage.time

            let seconds = Math.floor(duration / 1000)
            let minutes = Math.floor(seconds / 60)
            const hours = Math.floor(minutes / 60)

            seconds = seconds % 60
            minutes = minutes % 60

            return (
                hours.toString() + ':' + minutes.toString().padStart(2, '0') + ':' + seconds.toString().padStart(2, '0')
            )
        },
        alias: ['idle_duration'],
        description:
            'Returns time duration since the last message in the chat in HH:MM:SS format. Calculates from current time to last message timestamp. Returns "00:00:00" in tokenization mode or error for missing timestamps.\n\nUsage:: {{idleduration}}',
    })
}

export function registerClockCommands({ registerFunction, dateTimeFormat }: CBSRegistry) {
    registerFunction({
        name: 'date',
        hint: 'Returns the current date or formats a timestamp with the supplied pattern.',
        callback: (str, matcherArg, args, _vars) => {
            if (args.length === 0) {
                const now = new Date()
                return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`
            }
            const secondParam = args[1]
            let t = 0
            if (secondParam) {
                t = Number(secondParam) / 1000
                if (isNaN(t)) {
                    t = 0
                }
            }
            return dateTimeFormat(args[0], t)
        },
        alias: ['datetimeformat'],
        description:
            'Formats date/time using custom format string. No arguments returns YYYY-M-D. First argument is format string, optional second argument is unix timestamp.\n\nUsage:: {{date::YYYY-MM-DD}} or {{date::HH:mm:ss::1640995200000}}',
    })

    registerFunction({
        name: 'time',
        hint: 'Returns the current time or formats a timestamp with the supplied pattern.',
        callback: (str, matcherArg, args, _vars) => {
            if (args.length === 0) {
                const now = new Date()
                return `${now.getHours()}:${now.getMinutes()}:${now.getSeconds()}`
            }
            const secondParam = args[1]
            let t = 0
            if (secondParam) {
                t = Number(secondParam) / 1000
                if (isNaN(t)) {
                    t = 0
                }
            }
            return dateTimeFormat(args[0], t)
        },
        alias: [],
        description:
            'Formats date/time using custom format string. No arguments returns h:m:s. First argument is format string, optional second argument is unix timestamp.\n\nUsage:: {{time}} or {{time::HH:mm:ss::1640995200000}}',
    })
}
