import { codePlaceholder } from '../parser/codePlaceholder.ts'
import type { CBSRegistry } from '../cbs.ts'

export function registerOutputCommands({ registerFunction, callInternalFunction }: CBSRegistry) {
    registerFunction({
        name: 'hiddenkey',
        hint: 'Provides a lore activation key without adding it to the model request.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return ''
        },
        alias: [],
        description:
            'Works as a key for activation of lores, while not being included in the model request.\n\nUsage:: {{hidden_key::some_value}}',
    })

    registerFunction({
        name: 'reverse',
        hint: 'Reverses a string by Unicode code point.',
        callback: (str, matcherArg, args, _vars) => {
            return [...(args[0] ?? '')].reverse().join('')
        },
        alias: [],
        description: 'Reverses the input string.\n\nUsage:: {{reverse::some_value}}',
    })

    registerFunction({
        name: 'comment',
        hint: 'Adds a visible chat comment during display parsing.',
        callback: (str, matcherArg, args, _vars) => {
            if (!matcherArg.displaying) {
                return ''
            }
            return `<div class="risu-comment">${args[0]}</div>`
        },
        alias: [],
        description:
            'A comment CBS for commenting out code. unlike {{//}}, this one is displayed in the chat.\n\nUsage:: {{comment::this is a comment}}',
    })

    registerFunction({
        name: 'tex',
        hint: 'Wraps LaTeX in math delimiters for rendering.',
        callback: (str, matcherArg, args, _vars) => {
            return `$$${args[0]}$$`
        },
        alias: ['latex', 'katex'],
        description:
            'Renders LaTeX math expressions. Wraps the input in double dollar signs for display.\n\nUsage:: {{tex::E=mc^2}}',
    })

    registerFunction({
        name: 'ruby',
        hint: 'Renders ruby annotation text for East Asian typography.',
        callback: (str, matcherArg, args, _vars) => {
            return `<ruby>${args[0]}<rp> (</rp><rt>${args[1]}</rt><rp>) </rp></ruby>`
        },
        alias: ['furigana'],
        description:
            'Renders ruby text (furigana) for East Asian typography. Wraps base text and ruby text in appropriate HTML tags.\n\nUsage:: {{ruby::漢字::かんじ}}',
    })

    registerFunction({
        name: 'codeblock',
        hint: 'Renders code in a code block, optionally with syntax highlighting.',
        callback: (str, matcherArg, args, _vars) => {
            const code = args[args.length - 1]
            if (args.length > 1) {
                return codePlaceholder(args[0], code)
            }
            return `<pre><code>${code.replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code></pre>`
        },
        alias: [],
        description:
            'Formats text as a code block using HTML pre and code tags.\n\nUsage:: {{codeblock::some code here}}, or {{codeblock::language::some code here}} for syntax highlighting.',
    })

    registerFunction({
        name: 'bkspc',
        hint: 'Removes the last word from the current output.',
        callback: (str, matcherArg, _args, _vars) => {
            let root = matcherArg?.getNested?.()?.[0]
            if (!root) {
                return ''
            }
            root = root.trimEnd()

            let trimPointer = root.length - 1

            for (; trimPointer >= 0; trimPointer--) {
                const char = root[trimPointer]
                if (trimPointer === 0) {
                    break
                }
                if (char === ' ' || char === '\n' || char === '\t') {
                    break
                }
            }

            if (trimPointer === -1) {
                trimPointer = 0
            }

            matcherArg?.setNestedRoot(root.substring(0, trimPointer).trimEnd())
            return ''
        },
        alias: [],
        description:
            'Performs a backspace operation, removing the last word from the current output. Useful for correcting or modifying generated text dynamically.\n\nUsage:: hello world {{bkspc}} user → hello user',
    })

    registerFunction({
        name: 'erase',
        hint: 'Removes the last sentence from the current output.',
        callback: (str, matcherArg, _args, _vars) => {
            let root = matcherArg?.getNested?.()?.[0]
            if (!root) {
                return ''
            }
            root = root.trimEnd()

            let trimPointer = root.length - 1
            let sentenceEndFound = false

            for (; trimPointer >= 0; trimPointer--) {
                const char = root[trimPointer]
                if (char === '.' || char === '!' || char === '?' || char === '\n') {
                    sentenceEndFound = true
                    break
                }
                if (trimPointer === 0) {
                    break
                }
            }

            if (trimPointer === -1) {
                trimPointer = 0
            } else if (sentenceEndFound) {
                trimPointer += 1
            }
            matcherArg?.setNestedRoot(root.substring(0, trimPointer).trimEnd())
            return ''
        },
        alias: [],
        description:
            "performs a backspace operation, removing the last sentence from the current output. Useful for correcting or modifying generated text dynamically.\n\nUsage:: hello world. what's in {{erase}} what's up → hello world. what's up",
    })

    registerFunction({
        name: 'declare',
        hint: 'Registers a declaration that affects parser behavior.',
        callback: (str, matcherArg, args, _vars) => {
            matcherArg.var[`__declared_${args[0]}__`] = '1'
            return ''
        },
        alias: [],
        description:
            "Declares a data which can be used to change parser's behavior. Usage:: {{declare::declaration_name}}",
    })

    registerFunction({
        name: '//',
        hint: 'Introduces a comment in CBS source without emitting output.',
        callback: 'doc_only',
        alias: [],
        description: 'A comment CBS for commenting out code.\n\nUsage:: {{// this is a comment}}',
    })

    registerFunction({
        name: '?',
        hint: 'Evaluates an arithmetic or comparison expression.',
        callback: 'doc_only',
        alias: [],
        description:
            'Runs math operations on numbers. Supports +, -, *, /, %, ^ (exponentiation), % (modulo), < (less than), > (greater than), <= (less than or equal), >= (greater than or equal), == (equal), != (not equal), and brackets for grouping.\n\nUsage:: {{? 1+2}} → 3, {{? (2*3)+4}} → 10',
    })

    registerFunction({
        name: '__',
        callback: (str, matcherArg, args, _vars) => {
            return callInternalFunction(args)
        },
        alias: [],
        description: '**INTERNAL FUNCTION - DO NOT USE**',
        internalOnly: true,
    })
}
