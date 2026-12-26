import type { CBSRegistry, matcherArg } from '../cbs.ts'

export function registerMessageTimeCommands({
  registerFunction,
  getDatabase,
  makeArray,
  getSelectedCharID,
  getChatPage,
}: CBSRegistry) {
  function messages() {
    const character = getDatabase().characters[getSelectedCharID()]
    return character.chats[getChatPage(character)].message
  }

  function messageDate({ tokenizeAccurate, chatID }: matcherArg, format: (date: Date) => string) {
    if (tokenizeAccurate) return '00:00:00'
    if (chatID === -1) return '[Cannot get time]'
    const { time } = messages()[chatID]
    return time ? format(new Date(time)) : '[Cannot get time, message was sent in older version]'
  }

  function formatDuration(ms: number) {
    const seconds = Math.floor(ms / 1000)
    const minutes = Math.floor(seconds / 60)
    const pad = (value: number) => String(value % 60).padStart(2, '0')
    return `${Math.floor(minutes / 60)}:${pad(minutes)}:${pad(seconds)}`
  }
  registerFunction({
    name: 'messagetime',
    hint: "Returns the current message's local time, or a placeholder when unavailable.",
    callback: (_str, context) => messageDate(context, date => date.toLocaleTimeString()),
    alias: ['message_time'],
    description:
      'Returns the time when the current message was sent in local time format (HH:MM:SS). Returns "00:00:00" in tokenization mode or error messages for old/invalid messages.\n\nUsage:: {{messagetime}}',
  })
  registerFunction({
    name: 'messagedate',
    hint: "Returns the current message's local date, or a placeholder when unavailable.",
    callback: (_str, context) => messageDate(context, date => date.toLocaleDateString()),
    alias: ['message_date'],
    description:
      'Returns the date when the current message was sent in local date format. Returns "00:00:00" in tokenization mode or error messages for old/invalid messages.\n\nUsage:: {{messagedate}}',
  })
  registerFunction({
    name: 'messageunixtimearray',
    hint: 'Returns message timestamps in milliseconds as a JSON array; missing times are zero.',
    callback: () => makeArray(messages().map(message => String(message.time ?? 0))),
    alias: ['message_unixtime_array'],
    description:
      'Returns all message timestamps as a JSON array of unix timestamps (in milliseconds). Messages without timestamps show as 0.\n\nUsage:: {{messageunixtimearray}}',
  })
  registerFunction({
    name: 'unixtime',
    hint: 'Returns the current Unix timestamp in seconds.',
    callback: () => {
      const now = new Date()
      return (now.getTime() / 1000).toFixed(0)
    },
    description:
      'Returns the current unix timestamp in seconds as a string. Useful for time-based calculations and logging.\n\nUsage:: {{unixtime}}',
  })
  registerFunction({
    name: 'isotime',
    hint: 'Returns the current UTC time as hours, minutes, and seconds.',
    callback: () => {
      const now = new Date()
      return `${now.getUTCHours()}:${now.getUTCMinutes()}:${now.getUTCSeconds()}`
    },
    description:
      'Returns the current UTC time in HH:MM:SS format. Useful for timezone-independent time references.\n\nUsage:: {{isotime}}',
  })
  registerFunction({
    name: 'isodate',
    hint: 'Returns the current UTC date as year-month-day.',
    callback: () => {
      const now = new Date()
      return `${now.getUTCFullYear()}-${now.getUTCMonth() + 1}-${now.getUTCDate()}`
    },
    description:
      'Returns the current UTC date in YYYY-MM-DD format (month not zero-padded). Useful for timezone-independent date references.\n\nUsage:: {{isodate}}',
  })
  registerFunction({
    name: 'messageidleduration',
    hint: 'Returns the interval between the latest two user messages as HH:MM:SS.',
    callback: (_str, { tokenizeAccurate, chatID }) => {
      if (tokenizeAccurate) return '00:00:00'
      if (chatID === -1) return '[Cannot get time]'
      const history = messages()
      let last: (typeof history)[number] | undefined
      for (let i = chatID; i >= 0; i--) {
        const message = history[i]
        if (message.role !== 'user') continue
        if (!last) {
          last = message
          continue
        }
        if (!last.time) return '[Cannot get time, message was sent in older version]'
        if (!message.time) return '[Cannot get time, previous message was sent in older version]'
        return formatDuration(last.time - message.time)
      }
      return last ? '[No previous user message found]' : '[No user message found]'
    },
    alias: ['message_idle_duration'],
    description:
      'Returns time duration between the current and previous user messages in HH:MM:SS format. Requires valid message times. Returns error messages if no messages found or timestamps missing.\n\nUsage:: {{messageidleduration}}',
  })
  registerFunction({
    name: 'idleduration',
    hint: 'Returns the time since the last chat message as HH:MM:SS.',
    callback: (_str, { tokenizeAccurate }) => {
      if (tokenizeAccurate) return '00:00:00'
      const history = messages()
      if (!history.length) return '00:00:00'
      const { time } = history[history.length - 1]
      return time ? formatDuration(Date.now() - time) : '[Cannot get time, message was sent in older version]'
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
    callback: (str, matcherArg, args) => {
      if (args.length === 0) {
        const now = new Date()
        return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`
      }
      return dateTimeFormat(args[0], Number(args[1]) || 0)
    },
    alias: ['datetimeformat'],
    description:
      'Formats date/time using custom format string. No arguments returns YYYY-M-D. First argument is format string, optional second argument is a timestamp in milliseconds.\n\nUsage:: {{date::YYYY-MM-DD}} or {{date::HH:mm:ss::1640995200000}}',
  })
  registerFunction({
    name: 'time',
    hint: 'Returns the current time or formats a timestamp with the supplied pattern.',
    callback: (str, matcherArg, args) => {
      if (args.length === 0) {
        const now = new Date()
        return `${now.getHours()}:${now.getMinutes()}:${now.getSeconds()}`
      }
      return dateTimeFormat(args[0], Number(args[1]) || 0)
    },
    description:
      'Formats date/time using custom format string. No arguments returns h:m:s. First argument is format string, optional second argument is a timestamp in milliseconds.\n\nUsage:: {{time}} or {{time::HH:mm:ss::1640995200000}}',
  })
}
