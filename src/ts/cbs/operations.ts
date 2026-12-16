import { Buffer } from 'buffer'
import type { CBSRegistry } from '../cbs.ts'

export function registerOperationCommands({
    registerFunction,
    registerReusable,
    getDatabase,
    makeArray,
    parseArray,
    getSelectedCharID,
    getChatPage,
}: CBSRegistry) {
    registerFunction({
        name: 'button',
        hint: 'Returns button HTML that invokes the supplied trigger when clicked.',
        callback: (str, matcherArg, args, _vars) => {
            return `<button class="button-default" risu-trigger="${args[1]}">${args[0]}</button>`
        },
        alias: [],
        description:
            'Creates an HTML button element with specified text and trigger action. When clicked, executes the trigger command. Returns HTML button markup.\n\nUsage:: {{button::Click Me::trigger_command}}',
    })

    registerFunction({
        name: 'risu',
        hint: 'Returns Risuai logo image HTML, using 45 pixels when no size is given.',
        callback: (str, matcherArg, args, _vars) => {
            const size = args[0] || '45'
            return `<img src="/logo_512.png" style="height:${size}px;width:${size}px" />`
        },
        alias: [],
        description:
            'Displays the Risuai logo image with specified size in pixels. Default size is 45px if no argument provided. Returns HTML img element.\n\nUsage:: {{risu}} or {{risu::60}}',
    })

    registerFunction({
        name: 'equal',
        hint: 'Returns 1 when the argument strings are identical, otherwise 0.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0] === args[1] ? '1' : '0'
        },
        alias: [],
        description:
            'Compares two values for exact equality. Returns "1" if values are identical (string comparison), "0" otherwise. Case-sensitive.\n\nUsage:: {{equal::value1::value2}}',
    })

    registerFunction({
        name: 'notequal',
        hint: 'Returns 1 when the argument strings differ, otherwise 0.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0] !== args[1] ? '1' : '0'
        },
        alias: ['not_equal'],
        description:
            'Compares two values for inequality. Returns "1" if values are different (string comparison), "0" if identical. Case-sensitive.\n\nUsage:: {{notequal::value1::value2}}',
    })

    registerFunction({
        name: 'greater',
        hint: 'Returns 1 if the first numeric argument is greater, otherwise 0.',
        callback: (str, matcherArg, args, _vars) => {
            return Number(args[0]) > Number(args[1]) ? '1' : '0'
        },
        alias: [],
        description:
            'Compares two numeric values. Returns "1" if first number is greater than second, "0" otherwise. Converts arguments to numbers before comparison.\n\nUsage:: {{greater::10::5}}',
    })

    registerFunction({
        name: 'less',
        hint: 'Returns 1 if the first numeric argument is less, otherwise 0.',
        callback: (str, matcherArg, args, _vars) => {
            return Number(args[0]) < Number(args[1]) ? '1' : '0'
        },
        alias: [],
        description:
            'Compares two numeric values. Returns "1" if first number is less than second, "0" otherwise. Converts arguments to numbers before comparison.\n\nUsage:: {{less::5::10}}',
    })

    registerFunction({
        name: 'greaterequal',
        hint: 'Returns 1 if the first numeric argument is at least the second, otherwise 0.',
        callback: (str, matcherArg, args, _vars) => {
            return Number(args[0]) >= Number(args[1]) ? '1' : '0'
        },
        alias: ['greater_equal'],
        description:
            'Compares two numeric values. Returns "1" if first number is greater than or equal to second, "0" otherwise. Converts arguments to numbers before comparison.\n\nUsage:: {{greaterequal::10::10}}',
    })

    registerFunction({
        name: 'lessequal',
        hint: 'Returns 1 if the first numeric argument is at most the second, otherwise 0.',
        callback: (str, matcherArg, args, _vars) => {
            return Number(args[0]) <= Number(args[1]) ? '1' : '0'
        },
        alias: ['less_equal'],
        description:
            'Compares two numeric values. Returns "1" if first number is less than or equal to second, "0" otherwise. Converts arguments to numbers before comparison.\n\nUsage:: {{lessequal::5::5}}',
    })

    registerFunction({
        name: 'and',
        hint: 'Returns 1 only when both arguments are 1; otherwise returns 0.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0] === '1' && args[1] === '1' ? '1' : '0'
        },
        alias: [],
        description:
            'Performs logical AND on two boolean values. Returns "1" only if both arguments are "1", otherwise returns "0". Treats any value other than "1" as false.\n\nUsage:: {{and::1::1}}',
    })

    registerFunction({
        name: 'or',
        hint: 'Returns 1 when either argument is 1; otherwise returns 0.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0] === '1' || args[1] === '1' ? '1' : '0'
        },
        alias: [],
        description:
            'Performs logical OR on two boolean values. Returns "1" if either argument is "1", otherwise returns "0". Treats any value other than "1" as false.\n\nUsage:: {{or::1::0}}',
    })

    registerFunction({
        name: 'not',
        hint: 'Returns 0 when the input is 1; otherwise returns 1.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0] === '1' ? '0' : '1'
        },
        alias: [],
        description:
            'Performs logical NOT on a boolean value. Returns "0" if argument is "1", returns "1" for any other value. Inverts the boolean state.\n\nUsage:: {{not::1}}',
    })

    registerFunction({
        name: 'file',
        hint: 'Displays the filename in display mode; otherwise decodes Base64 content as UTF-8.',
        callback: (str, matcherArg, args, _vars) => {
            if (matcherArg.displaying) {
                return `<br><div class="risu-file">${args[0]}</div><br>`
            }
            return Buffer.from(args[1], 'base64').toString('utf-8')
        },
        alias: [],
        description:
            'Handles file display or decoding. In display mode, shows filename in a formatted div. Otherwise, decodes base64 content to UTF-8 text.\n\nUsage:: {{file::filename::base64content}}',
    })

    registerFunction({
        name: 'startswith',
        hint: 'Returns 1 if the first string starts with the second; otherwise 0.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0].startsWith(args[1]) ? '1' : '0'
        },
        alias: [],
        description:
            'Checks if a string starts with a specific substring. Returns "1" if the string begins with the substring, "0" otherwise. Case-sensitive.\n\nUsage:: {{startswith::Hello World::Hello}}',
    })

    registerFunction({
        name: 'endswith',
        hint: 'Returns 1 if the first string ends with the second; otherwise 0.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0].endsWith(args[1]) ? '1' : '0'
        },
        alias: [],
        description:
            'Checks if a string ends with a specific substring. Returns "1" if the string ends with the substring, "0" otherwise. Case-sensitive.\n\nUsage:: {{endswith::Hello World::World}}',
    })

    registerFunction({
        name: 'contains',
        hint: 'Returns 1 if the first string contains the second; otherwise 0.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0].includes(args[1]) ? '1' : '0'
        },
        alias: [],
        description:
            'Checks if a string contains a specific substring anywhere within it. Returns "1" if found, "0" otherwise. Case-sensitive.\n\nUsage:: {{contains::Hello World::lo Wo}}',
    })

    registerFunction({
        name: 'replace',
        hint: 'Replaces every occurrence of a substring with another string.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0].replaceAll(args[1], args[2])
        },
        alias: [],
        description:
            'Replaces all occurrences of a substring with a new string. Global replacement - changes every instance found. Case-sensitive.\n\nUsage:: {{replace::Hello World::o::0}} → Hell0 W0rld',
    })

    registerReusable({
        name: 'split',
        hint: 'Splits a string by a delimiter and returns the parts as a JSON array.',
        callback: (str, matcherArg, args, _vars) => {
            return makeArray(args[0].split(args[1]))
        },
        alias: [],
        description:
            'Splits a string into an array using the specified delimiter. Returns a JSON array of string parts.\n\nUsage:: {{split::apple,banana,cherry::,}} → ["apple","banana","cherry"]',
    })

    registerReusable({
        name: 'join',
        hint: "Joins a JSON array's elements with the specified separator.",
        callback: (str, matcherArg, args, _vars) => {
            return parseArray(args[0]).join(args[1])
        },
        alias: [],
        description:
            'Joins array elements into a single string using the specified separator. Takes a JSON array and delimiter.\n\nUsage:: {{join::["apple","banana"]::, }} → apple, banana',
    })

    registerReusable({
        name: 'spread',
        hint: "Joins a JSON array's elements with ::.",
        callback: (str, matcherArg, args, _vars) => {
            return parseArray(args[0]).join('::')
        },
        alias: [],
        description:
            'Joins array elements into a single string using "::" as separator. Specialized version of join for CBS array spreading.\n\nUsage:: {{spread::["a","b","c"]}} → a::b::c',
    })

    registerFunction({
        name: 'trim',
        hint: 'Removes leading and trailing whitespace from a string.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0].trim()
        },
        alias: [],
        description:
            'Removes leading and trailing whitespace from a string. Does not affect whitespace in the middle of the string.\n\nUsage:: {{trim::  hello world  }} → hello world',
    })

    registerFunction({
        name: 'length',
        hint: "Returns the string's length.",
        callback: (str, matcherArg, args, _vars) => {
            return args[0].length.toString()
        },
        alias: [],
        description:
            'Returns the character length of a string as a number. Counts all characters including spaces and special characters.\n\nUsage:: {{length::Hello}} → 5',
    })

    registerReusable({
        name: 'arraylength',
        hint: 'Returns the number of elements in a JSON array.',
        callback: (str, matcherArg, args, _vars) => {
            return parseArray(args[0]).length.toString()
        },
        alias: [],
        description:
            'Returns the number of elements in a JSON array as a string. Parses the array and counts elements.\n\nUsage:: {{arraylength::["a","b","c"]}} → 3',
    })

    registerFunction({
        name: 'lower',
        hint: 'Converts a string to lowercase.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0].toLocaleLowerCase()
        },
        alias: [],
        description:
            'Converts all characters in a string to lowercase using locale-aware conversion. Handles international characters properly.\n\nUsage:: {{lower::Hello WORLD}} → hello world',
    })

    registerFunction({
        name: 'upper',
        hint: 'Converts a string to uppercase.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0].toLocaleUpperCase()
        },
        alias: [],
        description:
            'Converts all characters in a string to uppercase using locale-aware conversion. Handles international characters properly.\n\nUsage:: {{upper::Hello world}} → HELLO WORLD',
    })

    registerFunction({
        name: 'capitalize',
        hint: 'Capitalizes the first character and leaves the rest unchanged.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0].charAt(0).toUpperCase() + args[0].slice(1)
        },
        alias: [],
        description:
            'Capitalizes only the first character of a string, leaving the rest unchanged. Useful for sentence-case formatting.\n\nUsage:: {{capitalize::hello world}} → Hello world',
    })

    registerFunction({
        name: 'round',
        hint: 'Rounds a number to the nearest integer.',
        callback: (str, matcherArg, args, _vars) => {
            return Math.round(Number(args[0])).toString()
        },
        alias: [],
        description:
            'Rounds a decimal number to the nearest integer using standard rounding rules (0.5 rounds up). Returns result as string.\n\nUsage:: {{round::3.7}} → 4',
    })

    registerFunction({
        name: 'floor',
        hint: 'Rounds a number down to the nearest integer.',
        callback: (str, matcherArg, args, _vars) => {
            return Math.floor(Number(args[0])).toString()
        },
        alias: [],
        description:
            'Rounds a decimal number down to the nearest integer (floor function). Always rounds towards negative infinity.\n\nUsage:: {{floor::3.9}} → 3',
    })

    registerFunction({
        name: 'ceil',
        hint: 'Rounds a number up to the nearest integer.',
        callback: (str, matcherArg, args, _vars) => {
            return Math.ceil(Number(args[0])).toString()
        },
        alias: [],
        description:
            'Rounds a decimal number up to the nearest integer (ceiling function). Always rounds towards positive infinity.\n\nUsage:: {{ceil::3.1}} → 4',
    })

    registerFunction({
        name: 'abs',
        hint: "Returns a number's absolute value.",
        callback: (str, matcherArg, args, _vars) => {
            return Math.abs(Number(args[0])).toString()
        },
        alias: [],
        description:
            'Returns the absolute value of a number (removes negative sign). Converts to positive value regardless of input sign.\n\nUsage:: {{abs::-5}} → 5',
    })

    registerFunction({
        name: 'remaind',
        hint: 'Returns the remainder after dividing the first number by the second.',
        callback: (str, matcherArg, args, _vars) => {
            return (Number(args[0]) % Number(args[1])).toString()
        },
        alias: [],
        description:
            'Returns the remainder after dividing first number by second (modulo operation). Useful for cycles and ranges.\n\nUsage:: {{remaind::10::3}} → 1',
    })

    registerFunction({
        name: 'previouschatlog',
        hint: 'Returns the chat message at the specified index, or Out of range.',
        callback: (str, matcherArg, args, _vars) => {
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            const chat = selchar?.chats?.[getChatPage(selchar)]
            return chat?.message[Number(args[0])]?.data ?? 'Out of range'
        },
        alias: ['previous_chat_log'],
        description:
            'Retrieves the message content at the specified index in the chat history. Returns "Out of range" if index is invalid.\n\nUsage:: {{previouschatlog::5}}',
    })

    registerFunction({
        name: 'tonumber',
        hint: 'Keeps numeric characters and decimal points from a string.',
        callback: (str, matcherArg, args, _vars) => {
            return [...args[0]]
                .filter(v => {
                    return !isNaN(Number(v)) || v === '.'
                })
                .join('')
        },
        alias: [],
        description:
            'Extracts only numeric characters (0-9) and decimal points from a string, removing all other characters.\n\nUsage:: {{tonumber::abc123.45def}} → 123.45',
    })

    registerFunction({
        name: 'pow',
        hint: 'Raises the first number to the power of the second.',
        callback: (str, matcherArg, args, _vars) => {
            return Math.pow(Number(args[0]), Number(args[1])).toString()
        },
        alias: [],
        description:
            'Calculates the power of a number (base raised to exponent). Performs mathematical exponentiation.\n\nUsage:: {{pow::2::3}} → 8 (2³)',
    })
}
