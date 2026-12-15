import { Buffer } from 'buffer'
import type { CBSRegistry } from '../cbs.ts'

export function registerUtilityCommands({
    registerFunction,
    registerReusable,
    getDatabase,
    pickHashRand,
    getGenerationModelString,
    getGenerationModelMetadata,
    isNodeServer,
    isMobile,
    pocketKeiVer,
}: CBSRegistry) {
    registerFunction({
        name: 'fixnum',
        hint: 'Formats a number with the specified number of decimal places.',
        callback: (str, matcherArg, args, _vars) => {
            return Number(args[0]).toFixed(Number(args[1]))
        },
        alias: ['fixnumber'],
        description:
            'Rounds a number to the specified number of decimal places. Uses toFixed() method for consistent formatting.\n\nUsage:: {{fixnum::3.14159::2}} → 3.14',
    })

    registerFunction({
        name: 'unicodeencode',
        hint: 'Returns the UTF-16 code unit at the selected string index.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0].charCodeAt(args[1] ? Number(args[1]) : 0).toString()
        },
        alias: ['unicode_encode'],
        description:
            'Returns the Unicode code point of a character at the specified index (default 0) in the string. Returns numeric code as string.\n\nUsage:: {{unicodeencode::A}} → 65',
    })

    registerFunction({
        name: 'unicodedecode',
        hint: 'Converts a decimal character code to a character.',
        callback: (str, matcherArg, args, _vars) => {
            return String.fromCharCode(Number(args[0]))
        },
        alias: ['unicode_decode'],
        description:
            'Converts a Unicode code point number back to its corresponding character. Inverse of unicodeencode.\n\nUsage:: {{unicodedecode::65}} → A',
    })

    registerFunction({
        name: 'u',
        hint: 'Converts a hexadecimal character code to a character.',
        callback: (str, matcherArg, args, _vars) => {
            return String.fromCharCode(parseInt(args[0], 16))
        },
        alias: ['unicodedecodefromhex'],
        description:
            'Converts a hexadecimal Unicode code to its corresponding character. Useful for special characters and symbols.\n\nUsage:: {{u::41}} → A',
    })

    registerFunction({
        name: 'ue',
        hint: 'Converts a hexadecimal character code to a character.',
        callback: (str, matcherArg, args, _vars) => {
            return String.fromCharCode(parseInt(args[0], 16))
        },
        alias: ['unicodeencodefromhex'],
        description:
            'Converts a hexadecimal Unicode code to its corresponding character. Alias for {{u}}.\n\nUsage:: {{ue::41}} → A',
    })

    registerFunction({
        name: 'hash',
        hint: 'Returns a deterministic seven-digit number derived from a string.',
        callback: (str, matcherArg, args, _vars) => {
            return (pickHashRand(0, args[0]) * 10000000 + 1).toFixed(0).padStart(7, '0')
        },
        alias: [],
        description:
            'Generates a deterministic 7-digit number based on the input string hash. Same input always produces the same output. Useful for consistent randomization.\n\nUsage:: {{hash::hello}} → 1234567',
    })

    registerFunction({
        name: 'randint',
        hint: 'Returns a random integer between the supplied bounds, inclusive.',
        callback: (str, matcherArg, args, _vars) => {
            const min = Number(args[0])
            const max = Number(args[1])
            if (isNaN(min) || isNaN(max)) {
                return 'NaN'
            }
            return (Math.floor(Math.random() * (max - min + 1)) + min).toString()
        },
        alias: [],
        description:
            'Generates a random integer between min and max values (inclusive). Returns "NaN" if arguments are not valid numbers.\n\nUsage:: {{randint::1::10}} → random number 1-10',
    })

    registerFunction({
        name: 'dice',
        hint: 'Rolls the specified number of dice and returns their total.',
        callback: (str, matcherArg, args, _vars) => {
            const notation = args[0].split('d')
            const num = Number(notation[0])
            const sides = Number(notation[1])
            if (isNaN(num) || isNaN(sides)) {
                return 'NaN'
            }
            let total = 0
            for (let i = 0; i < num; i++) {
                total += Math.floor(Math.random() * sides) + 1
            }
            return total.toString()
        },
        alias: [],
        description:
            'Simulates dice rolling using standard RPG notation (XdY = X dice with Y sides each). Returns sum of all dice rolls.\n\nUsage:: {{dice::2d6}} → random number 2-12',
    })

    registerFunction({
        name: 'fromhex',
        hint: 'Converts a hexadecimal string to a decimal number.',
        callback: (str, matcherArg, args, _vars) => {
            return Number.parseInt(args[0], 16).toString()
        },
        alias: [],
        description:
            'Converts a hexadecimal string to its decimal number equivalent. Parses base-16 input to base-10 output.\n\nUsage:: {{fromhex::FF}} → 255',
    })

    registerFunction({
        name: 'tohex',
        hint: 'Converts a decimal number to a hexadecimal string.',
        callback: (str, matcherArg, args, _vars) => {
            return Number.parseInt(args[0]).toString(16)
        },
        alias: [],
        description:
            'Converts a decimal number to its hexadecimal string representation. Parses base-10 input to base-16 output.\n\nUsage:: {{tohex::255}} → ff',
    })

    registerReusable({
        name: 'metadata',
        hint: 'Returns system or model metadata for a supported key.',
        callback: (str, matcherArg, args, _vars) => {
            const db = getDatabase()
            switch (args[0].toLocaleLowerCase()) {
                case 'mobile': {
                    return isMobile ? '1' : '0'
                }
                case 'local': {
                    return '0'
                }
                case 'node': {
                    return isNodeServer ? '1' : '0'
                }
                case 'version': {
                    return pocketKeiVer
                }
                case 'majorversion':
                case 'majorver':
                case 'major': {
                    return pocketKeiVer.split('.')[0]
                }
                case 'language':
                case 'locale':
                case 'lang': {
                    return db.language
                }
                case 'browserlanguage':
                case 'browserlocale':
                case 'browserlang': {
                    return navigator.language
                }
                case 'modelshortname': {
                    return getGenerationModelMetadata('model').shortName
                }
                case 'modelname': {
                    return getGenerationModelString()
                }
                case 'modelinternalid': {
                    return getGenerationModelMetadata('model').internalId
                }
                case 'modelformat': {
                    return getGenerationModelMetadata('model').format
                }
                case 'modelprovider': {
                    return getGenerationModelMetadata('model').provider
                }
                case 'modeltokenizer': {
                    return getGenerationModelMetadata('model').tokenizer
                }
                case 'imateapot': {
                    return '🫖'
                }
                case 'risutype': {
                    return 'node'
                }
                case 'maxcontext': {
                    return db.maxContext.toString()
                }
                default: {
                    return `Error: ${args[0]} is not a valid metadata key.`
                }
            }
        },
        alias: [],
        description:
            'Returns various system and application metadata. Supported keys: mobile, local, node, version, language, modelname, etc. Returns error message for invalid keys.\n\nUsage:: {{metadata::version}}',
    })

    registerFunction({
        name: 'iserror',
        hint: 'Returns 1 if a string starts with error:, otherwise 0.',
        callback: (str, matcherArg, args, _vars) => {
            return args[0].toLocaleLowerCase().startsWith('error:') ? '1' : '0'
        },
        alias: [],
        description:
            'Checks if a string starts with "error:" (case-insensitive). Returns "1" if it\'s an error message, "0" otherwise. Useful for error handling.\n\nUsage:: {{iserror::Error: failed}} → 1',
    })

    registerFunction({
        name: 'xor',
        hint: 'Encodes a string with XOR obfuscation and Base64.',
        callback: (str, matcherArg, args, _vars) => {
            const buf = new TextEncoder().encode(args[0])
            for (let i = 0; i < buf.length; i++) {
                buf[i] ^= 0xff
            }
            return Buffer.from(buf).toString('base64')
        },
        alias: ['xorencrypt', 'xorencode', 'xore'],
        description:
            'Encrypts a string using XOR cipher with 0xFF key and encodes result as base64. Simple obfuscation method. Reversible with xordecrypt.\n\nUsage:: {{xor::hello}}',
    })

    registerFunction({
        name: 'xordecrypt',
        hint: 'Decodes and reverses the XOR/Base64 encoding.',
        callback: (str, matcherArg, args, _vars) => {
            const buf = Buffer.from(args[0], 'base64')
            for (let i = 0; i < buf.length; i++) {
                buf[i] ^= 0xff
            }
            return new TextDecoder().decode(buf)
        },
        alias: ['xordecode', 'xord'],
        description:
            'Decrypts a base64-encoded XOR-encrypted string back to original text. Reverses the xor function using same 0xFF key.\n\nUsage:: {{xordecrypt::base64string}}',
    })

    registerFunction({
        name: 'crypt',
        hint: 'Shifts Unicode characters with a Caesar cipher.',
        callback: (str, matcherArg, args, _vars) => {
            let shift = args[1] ? Number(args[1]) : 32768
            if (isNaN(shift)) {
                shift = 32768
            }

            let result = ''
            for (let i = 0; i < args[0].length; i++) {
                const charCode = args[0].charCodeAt(i)
                if (charCode > 65535) {
                    result += args[0][i]
                    continue
                }
                let shiftedCode = charCode + shift
                if (shiftedCode > 65535) {
                    shiftedCode -= 65536
                }
                result += String.fromCharCode(shiftedCode)
            }
            return result
        },
        alias: ['crypto', 'caesar', 'encrypt', 'decrypt'],
        description:
            'Applies Caesar cipher encryption/decryption with custom shift value (default 32768). Shifts Unicode character codes within 16-bit range. By using default shift, it can be used for both encryption and decryption.\n\nUsage:: {{crypt::hello}} or {{crypt::hello::1000}}',
    })
}
