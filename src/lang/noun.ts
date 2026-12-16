export function createNoun(locale: string) {
    const rules = new Intl.PluralRules(locale)
    return (singular: string, plural = singular) => ({
        singular,
        plural,
        count: (value: number) => (rules.select(value) === 'one' ? singular : plural),
    })
}

const en = createNoun('en')

export function englishNoun(singular: string, plural = singular + 's') {
    return en(singular, plural)
}
