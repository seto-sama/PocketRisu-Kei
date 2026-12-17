import type { CBSRegistry, matcherArg } from '../cbs.ts'

export function registerRandomCommands({
  registerFunction,
  getDatabase,
  parseArray,
  pickHashRand,
  getSelectedCharID,
  getChatPage,
}: CBSRegistry) {
  const randomPickImpl = (matcherArg: matcherArg, args: string[], rand: number): string => {
    if (args.length === 0) return rand.toString()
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

  function chatRandom(index = 0) {
    const character = getDatabase().characters[getSelectedCharID()]
    const chat = character.chats[getChatPage(character)]
    return pickHashRand(chat.message.length + index * 15, character.chaId + (chat.id ?? ''))
  }

  function roll(notation: string | undefined, random: (index: number) => number) {
    if (notation === undefined) return '1'
    const parts = notation.split('d')
    let count = 1
    let sides = 6
    if (parts.length === 1) sides = Number(parts[0])
    if (parts.length === 2) {
      count = Number(parts[0] || 1)
      sides = Number(parts[1] || 6)
    }
    if (!(count >= 1 && sides >= 1)) return 'NaN'
    let total = 0
    for (let i = 0; i < count; i++) total += Math.floor(random(i) * sides) + 1
    return total.toString()
  }
  registerFunction({
    name: 'random',
    hint: 'Picks a random value from arguments or a delimited list.',
    callback: (_str, matcherArg, args) => randomPickImpl(matcherArg, args, Math.random()),
    description:
      'Returns a random number between 0 and 1 if no arguments. With one argument, returns a random element from the provided array or string split by commas/colons. With multiple arguments, returns a random argument.\n\nUsage:: {{random}} or {{random::a,b,c}} → "b"',
  })
  registerFunction({
    name: 'pick',
    hint: 'Picks a chat-stable value from arguments or a delimited list.',
    callback: (_str, matcherArg, args) => randomPickImpl(matcherArg, args, chatRandom()),
    description:
      'Returns a random number between 0 and 1 if no arguments. With one argument, returns a random element from the provided array or string split by commas/colons. With multiple arguments, returns a random argument. unlike {{random}}, uses a hash-based randomization based on chat ID and character ID for consistent results across messages.\n\nUsage:: {{pick}} or {{pick::a,b,c}} → "b"',
  })
  registerFunction({
    name: 'roll',
    hint: 'Rolls dice and returns their sum.',
    callback: (_str, _matcherArg, args) => roll(args[0], Math.random),
    description:
      'Simulates rolling dice using standard RPG notation (XdY = X dice with Y sides each). Returns sum of all dice rolls. If no arguments, defaults to 1d6.\n\nUsage:: {{roll::2d6}} → random number 2-12, {{roll::20}} → random number 1-20',
  })
  registerFunction({
    name: 'rollp',
    hint: 'Returns a chat-stable dice roll sum.',
    callback: (_str, _matcherArg, args) => roll(args[0], chatRandom),
    alias: ['rollpick'],
    description:
      'Simulates rolling dice using standard RPG notation (XdY = X dice with Y sides each). Returns sum of all dice rolls. If no arguments, defaults to 1d6. Unlike {{roll}}, uses a hash-based randomization based on chat ID and character ID for consistent results across messages.\n\nUsage:: {{rollp::2d6}} → random number 2-12, {{rollp::20}} → random number 1-20',
  })
}
