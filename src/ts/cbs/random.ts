import type { CBSRegistry, matcherArg } from '../cbs.ts'

export function registerRandomCommands({
    registerFunction,
    getDatabase,
    parseArray,
    pickHashRand,
    getSelectedCharID,
    getChatPage,
}: CBSRegistry) {
    const randomPickImpl = (str: string, matcherArg: matcherArg, args: string[], rand: number): string => {
        if (args.length === 0) {
            return rand.toString()
        }

        let arr: unknown[]
        if (args.length === 1) {
            if (args[0].startsWith('[') && args[0].endsWith(']')) {
                arr = parseArray(args[0])
            } else {
                arr = args[0].replace(/\\,/g, '§X').split(/[:,]/g)
            }
        } else {
            arr = args
        }

        const index = matcherArg.tokenizeAccurate ? 0 : Math.floor(rand * arr.length)
        const element = arr[index]
        return typeof element === 'string' ? element.replace(/§X/g, ',') : (JSON.stringify(element) ?? '')
    }

    registerFunction({
        name: 'random',
        hint: 'Picks a random value from arguments or a delimited list.',
        callback: (str, matcherArg, args, _vars) => {
            return randomPickImpl(str, matcherArg, args, Math.random())
        },
        alias: [],
        description:
            'Returns a random number between 0 and 1 if no arguments. With one argument, returns a random element from the provided array or string split by commas/colons. With multiple arguments, returns a random argument.\n\nUsage:: {{random}} or {{random::a,b,c}} → "b"',
    })

    registerFunction({
        name: 'pick',
        hint: 'Picks a chat-stable value from arguments or a delimited list.',
        callback: (str, matcherArg, args, _vars) => {
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            const selChat = selchar.chats[getChatPage(selchar)]
            const cid = selChat.message.length
            const hashRand = pickHashRand(cid, selchar.chaId + (selChat.id ?? ''))
            return randomPickImpl(str, matcherArg, args, hashRand)
        },
        alias: [],
        description:
            'Returns a random number between 0 and 1 if no arguments. With one argument, returns a random element from the provided array or string split by commas/colons. With multiple arguments, returns a random argument. unlike {{random}}, uses a hash-based randomization based on chat ID and character ID for consistent results across messages.\n\nUsage:: {{pick}} or {{pick::a,b,c}} → "b"',
    })

    registerFunction({
        name: 'roll',
        hint: 'Rolls dice and returns their sum.',
        callback: (str, matcherArg, args, _vars) => {
            if (args.length === 0) {
                return '1'
            }
            const notation = args[0].split('d')
            let num = 1
            let sides = 6
            if (notation.length === 2) {
                num = Number(notation[0] || 1)
                sides = Number(notation[1] || 6)
            } else if (notation.length === 1) {
                sides = Number(notation[0])
            }
            if (isNaN(num) || isNaN(sides) || num < 1 || sides < 1) {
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
            'Simulates rolling dice using standard RPG notation (XdY = X dice with Y sides each). Returns sum of all dice rolls. If no arguments, defaults to 1d6.\n\nUsage:: {{roll::2d6}} → random number 2-12, {{roll::20}} → random number 1-20',
    })

    registerFunction({
        name: 'rollp',
        hint: 'Returns a chat-stable dice roll sum.',
        callback: (str, matcherArg, args, _vars) => {
            if (args.length === 0) {
                return '1'
            }
            const notation = args[0].split('d')
            let num = 1
            let sides = 6
            if (notation.length === 2) {
                num = Number(notation[0] || 1)
                sides = Number(notation[1] || 6)
            } else if (notation.length === 1) {
                sides = Number(notation[0])
            }
            if (isNaN(num) || isNaN(sides) || num < 1 || sides < 1) {
                return 'NaN'
            }
            let total = 0
            for (let i = 0; i < num; i++) {
                const db = getDatabase()
                const selchar = db.characters[getSelectedCharID()]
                const selChat = selchar.chats[getChatPage(selchar)]
                const cid = selChat.message.length + i * 15
                const hashRand = pickHashRand(cid, selchar.chaId + (selChat.id ?? ''))
                total += Math.floor(hashRand * sides) + 1
            }

            return total.toString()
        },
        alias: ['rollpick'],
        description:
            'Simulates rolling dice using standard RPG notation (XdY = X dice with Y sides each). Returns sum of all dice rolls. If no arguments, defaults to 1d6. Unlike {{roll}}, uses a hash-based randomization based on chat ID and character ID for consistent results across messages.\n\nUsage:: {{rollp::2d6}} → random number 2-12, {{rollp::20}} → random number 1-20',
    })
}
