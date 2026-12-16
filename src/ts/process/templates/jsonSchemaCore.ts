export function convertInterfaceToSchemaCore(int: string, render: (text: string) => string) {
    if (!int.startsWith('interface ') && !int.startsWith('export interface ')) {
        return JSON.parse(int)
    }

    int = render(int)

    type SchemaProp = {
        type: 'array' | 'string' | 'number' | 'boolean'
        items?: SchemaProp
        enum?: string[]
        const?: string
    }

    const lines = int.split('\n')
    const schema = {
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        additionalProperties: false,
        properties: {} as { [key: string]: SchemaProp },
        required: [] as string[],
    }
    for (let i = 1; i < lines.length; i++) {
        let content = lines[i].trim()
        if (content === '{') {
            continue
        }
        if (content === '}') {
            continue
        }
        if (content === '') {
            continue
        }

        const placeHolders: string[] = []

        content = content
            .replace(/\\"/gu, '\uE9b4a')
            .replace(/\\'/gu, '\uE9b4b')
            .replace(/"(.+?)"/gu, function (match, _p1) {
                placeHolders.push(match)
                return `\uE9b4d${placeHolders.length - 1}`
            })
            .replace(/'(.+?)'/gu, function (match, p1) {
                placeHolders.push(`"${p1}"`)
                return `\uE9b4d${placeHolders.length - 1}`
            })

            .split('//')[0]
            .trim()

            .replace(/((number)|(string)|(boolean))\[\]/gu, 'Array<$1>')

        if (content.endsWith(',') || content.endsWith(';')) {
            content = content.slice(0, -1)
        }

        const spData = content.replace(/ /g, '').split(':')

        if (spData.length !== 2) {
            throw 'SyntaxError Found'
        }

        const [property, typeData] = spData

        switch (typeData) {
            case 'string':
            case 'number':
            case 'boolean': {
                schema.properties[property] = {
                    type: typeData,
                }
                break
            }
            case 'Array<string>':
            case 'Array<number>':
            case 'Array<boolean>': {
                const ogType = typeData.slice(6, -1)

                schema.properties[property] = {
                    type: 'array',
                    items: {
                        type: ogType as 'string' | 'number' | 'boolean',
                    },
                }
                break
            }
            default: {
                const types = typeData.split('|')
                const strings: string[] = []
                for (const t of types) {
                    if (!t.startsWith('\uE9b4d')) {
                        throw 'Unsupported Type Detected'
                    }
                    const textIndex = t.replace('\uE9b4d', '')
                    const text = placeHolders[parseInt(textIndex)]
                    const textParsed = JSON.parse(text.replace(/\uE9b4a/gu, '\\"').replace(/\uE9b4b/gu, "\\'"))
                    strings.push(textParsed)
                }
                if (strings.length === 1) {
                    schema.properties[property] = {
                        type: 'string',
                        const: strings[0],
                    }
                } else {
                    schema.properties[property] = {
                        type: 'string',
                        enum: strings,
                    }
                }
            }
        }

        schema.required.push(property)
    }
    return schema
}
