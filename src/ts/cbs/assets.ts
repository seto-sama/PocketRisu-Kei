import { characterAssetPromptList } from '../assetPromptList.ts'
import type { CBSRegistry } from '../cbs.ts'

export function registerAssetCommands({
    registerFunction,
    registerReusable,
    getDatabase,
    makeArray,
    getSelectedCharID,
    getGenerationModelMetadata,
}: CBSRegistry) {
    registerReusable({
        name: 'assetlist',
        hint: "Returns the current character's additional asset names as a JSON array.",
        callback: (_str, _matcherArg, _args, _vars) => {
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            if (!selchar) {
                return ''
            }
            return makeArray(
                selchar.additionalAssets?.map(f => {
                    return f[0]
                }),
            )
        },
        alias: ['emotionlist'],
        description:
            'Returns a JSON array of additional asset names for the current character. These are extra images/files beyond the main avatar. Returns empty string for groups or characters without assets.\n\nUsage:: {{assetlist}}',
    })

    registerReusable({
        name: 'prefillsupported',
        hint: 'Returns 1 if the current model supports prefill; otherwise 0.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return getGenerationModelMetadata('model').supportsPrefill ? '1' : '0'
        },
        alias: ['prefill_supported', 'prefill'],
        description:
            'Returns "1" if the current AI model supports prefill functionality (Kimi, DeepSeek, or a Custom preset with hasPrefill), "0" otherwise. Prefill allows pre-filling the assistant\'s response start.\n\nUsage:: {{prefillsupported}}',
    })

    registerFunction({
        name: 'screenwidth',
        hint: 'Returns the viewport width in pixels.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return window.innerWidth.toString()
        },
        alias: ['screen_width'],
        description:
            'Returns the current screen/viewport width in pixels as a string. Updates dynamically with window resizing. Useful for responsive layouts.\n\nUsage:: {{screenwidth}}',
    })

    registerFunction({
        name: 'screenheight',
        hint: 'Returns the viewport height in pixels.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return window.innerHeight.toString()
        },
        alias: ['screen_height'],
        description:
            'Returns the current screen/viewport height in pixels as a string. Updates dynamically with window resizing. Useful for responsive layouts.\n\nUsage:: {{screenheight}}',
    })

    registerFunction({
        name: 'cbr',
        hint: 'Returns an escaped newline, or repeats the matched text when given an argument.',
        callback: (str, matcherArg, args, _vars) => {
            if (args.length > 0) {
                return str.repeat(Number(args[0]) < 1 ? 1 : Number(args[0]))
            }
            return '\\n'
        },
        alias: ['cnl', 'cnewline'],
        description:
            'Returns an escaped newline character (\\\\n). With optional numeric argument, repeats the character that many times (minimum 1).\n\nUsage:: {{cbr}} or {{cbr::3}}',
    })

    registerFunction({
        name: 'decbo',
        hint: 'Displays a literal opening curly brace.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return '\uE9b8'
        },
        alias: ['displayescapedcurlybracketopen'],
        description:
            "Returns a special Unicode character that displays as an opening curly bracket { but won't be parsed as CBS syntax. Used to display literal braces in output.\n\nUsage:: {{decbo}}",
    })

    registerFunction({
        name: 'decbc',
        hint: 'Displays a literal closing curly brace.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return '\uE9b9'
        },
        alias: ['displayescapedcurlybracketclose'],
        description:
            "Returns a special Unicode character that displays as a closing curly bracket } but won't be parsed as CBS syntax. Used to display literal braces in output.\n\nUsage:: {{decbc}}",
    })

    registerFunction({
        name: 'bo',
        hint: 'Displays literal opening double curly braces.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return '\uE9b8\uE9b8'
        },
        alias: ['ddecbo', 'doubledisplayescapedcurlybracketopen'],
        description:
            "Returns two special Unicode characters that display as opening double curly brackets {{ but won't be parsed as CBS syntax. Used to display literal CBS syntax.\n\nUsage:: {{bo}}",
    })

    registerFunction({
        name: 'bc',
        hint: 'Displays literal closing double curly braces.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return '\uE9b9\uE9b9'
        },
        alias: ['ddecbc', 'doubledisplayescapedcurlybracketclose'],
        description:
            "Returns two special Unicode characters that display as closing double curly brackets }} but won't be parsed as CBS syntax. Used to display literal CBS syntax.\n\nUsage:: {{bc}}",
    })

    registerFunction({
        name: 'displayescapedbracketopen',
        hint: 'Displays a literal opening parenthesis.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return '\uE9BA'
        },
        alias: ['debo', '('],
        description:
            "Returns a special Unicode character that displays as an opening parenthesis ( but won't interfere with parsing. Used for literal parentheses in output.\n\nUsage:: {{displayescapedbracketopen}}",
    })

    registerFunction({
        name: 'displayescapedbracketclose',
        hint: 'Displays a literal closing parenthesis.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return '\uE9BB'
        },
        alias: ['debc', ')'],
        description:
            "Returns a special Unicode character that displays as a closing parenthesis ) but won't interfere with parsing. Used for literal parentheses in output.\n\nUsage:: {{displayescapedbracketclose}}",
    })

    registerFunction({
        name: 'displayescapedanglebracketopen',
        hint: 'Displays a literal opening angle bracket.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return '\uE9BC'
        },
        alias: ['deabo', '<'],
        description:
            "Returns a special Unicode character that displays as an opening angle bracket < but won't interfere with HTML parsing. Used for literal angle brackets.\n\nUsage:: {{displayescapedanglebracketopen}}",
    })

    registerFunction({
        name: 'displayescapedanglebracketclose',
        hint: 'Displays a literal closing angle bracket.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return '\uE9BD'
        },
        alias: ['deabc', '>'],
        description:
            "Returns a special Unicode character that displays as a closing angle bracket > but won't interfere with HTML parsing. Used for literal angle brackets.\n\nUsage:: {{displayescapedanglebracketclose}}",
    })

    registerFunction({
        name: 'displayescapedcolon',
        hint: 'Displays a literal colon.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return '\uE9BE'
        },
        alias: ['dec', ':'],
        description:
            "Returns a special Unicode character that displays as a colon : but won't be parsed as CBS argument separator. Used for literal colons in output.\n\nUsage:: {{displayescapedcolon}}",
    })

    registerFunction({
        name: 'displayescapedsemicolon',
        hint: 'Displays a literal semicolon.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return '\uE9BF'
        },
        alias: [';'],
        description:
            "Returns a special Unicode character that displays as a semicolon ; but won't interfere with parsing. Used for literal semicolons in output.\n\nUsage:: {{displayescapedsemicolon}}",
    })

    registerReusable({
        name: 'chardisplayasset',
        hint: "Returns asset names allowed by the current character's display settings.",
        callback: (str, matcherArg, args, _vars) => {
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]

            if (!selchar.prebuiltAssetCommand) {
                return args[0] === 'grouped' ? '' : makeArray([])
            }

            if (args[0] === 'grouped') {
                return characterAssetPromptList(selchar)
            }

            const excludes = selchar.prebuiltAssetExclude ?? []
            const arr = (selchar?.additionalAssets ?? []).filter(f => {
                return !excludes.includes(f[1])
            })

            return makeArray(
                arr.map(f => {
                    return f[0]
                }),
            )
        },
        alias: [],
        description:
            "Returns a JSON array of character display asset names, filtered by prebuilt asset exclusion settings. Only includes assets not in the exclude list. With `grouped`, returns the asset prompt's insertion rules with its character and keyword lists instead.\n\nUsage:: {{chardisplayasset}}, {{chardisplayasset::grouped}}",
    })
}

export function registerModuleCommands({ registerReusable, makeArray, getModules }: CBSRegistry) {
    registerReusable({
        name: 'moduleenabled',
        hint: 'Returns 1 if a module namespace is loaded; otherwise 0.',
        callback: (str, matcherArg, args, _vars) => {
            const modules = getModules()
            for (const module of modules) {
                if (module.namespace === args[0]) {
                    return '1'
                }
            }
            return '0'
        },
        alias: ['module_enabled'],
        description:
            'Checks if a module with the specified namespace is currently enabled/loaded. Returns "1" if found, "0" otherwise.\n\nUsage:: {{moduleenabled::mymodule}}',
    })

    registerReusable({
        name: 'moduleassetlist',
        hint: "Returns a module's asset names as a JSON array, or an empty string if absent.",
        callback: (str, matcherArg, args, _vars) => {
            const module = getModules()?.find(f => {
                return f.namespace === args[0]
            })
            if (!module) {
                return ''
            }
            return makeArray(
                module.assets?.map(f => {
                    return f[0]
                }),
            )
        },
        alias: ['module_assetlist'],
        description:
            'Returns a JSON array of asset names for the specified module namespace. Returns empty string if module not found.\n\nUsage:: {{moduleassetlist::mymodule}}',
    })
}
