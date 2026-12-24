const INITIALS = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'
const FINALS = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'
const FIRST_SYLLABLE = 0xac00
const SYLLABLES_PER_INITIAL = 588

// Input methods join consonants typed in a row, such as ㄱㅅ into ㄳ.
const JOINED: Record<string, string> = {
  ㄳ: 'ㄱㅅ',
  ㄵ: 'ㄴㅈ',
  ㄶ: 'ㄴㅎ',
  ㄺ: 'ㄹㄱ',
  ㄻ: 'ㄹㅁ',
  ㄼ: 'ㄹㅂ',
  ㄽ: 'ㄹㅅ',
  ㄾ: 'ㄹㅌ',
  ㄿ: 'ㄹㅍ',
  ㅀ: 'ㄹㅎ',
  ㅄ: 'ㅂㅅ',
}

function syllableRange(first: number, count: number, literal = '') {
  return `[${literal}${String.fromCharCode(first)}-${String.fromCharCode(first + count - 1)}]`
}

function charPattern(char: string) {
  const initial = INITIALS.indexOf(char)
  if (initial < 0) return char.replace(/[\\^$.*+?()[\]{}|]/, '\\$&')
  return syllableRange(FIRST_SYLLABLE + initial * SYLLABLES_PER_INITIAL, SYLLABLES_PER_INITIAL, char)
}

export function hangulPattern(query: string): RegExp | null {
  const text = query.replace(/\s/g, '').replace(/[ㄳ-ㅄ]/g, char => JOINED[char] ?? char)
  const endsInSyllable = /[가-힣]$/.test(text)
  if (!endsInSyllable && !/[ㄱ-ㅎ]/.test(text)) return null
  const parts = [...text].map(charPattern)
  if (endsInSyllable) {
    const last = text.charCodeAt(text.length - 1)
    const final = (last - FIRST_SYLLABLE) % FINALS.length
    const open = last - final
    // The last consonant may move to the next syllable.
    if (final) {
      const consonants = JOINED[FINALS[final]] ?? FINALS[final]
      const kept = consonants.length === 2 ? FINALS.indexOf(consonants[0]) : 0
      const moved = String.fromCharCode(open + kept) + '\\s*' + charPattern(consonants.at(-1)!)
      parts[parts.length - 1] = `(?:${text.at(-1)}|${moved})`
    } else {
      parts[parts.length - 1] = syllableRange(open, FINALS.length)
    }
  }
  return new RegExp(parts.join('\\s*'), 'i')
}
