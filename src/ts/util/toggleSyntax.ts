export type sidebarToggleGroup = {
    key?: string
    value?: string
    type: 'group'
    children: sidebarToggle[]
}

export type sidebarToggleGroupEnd = {
    key?: string
    value?: string
    type: 'groupEnd'
}

export type sidebarToggle =
    | sidebarToggleGroup
    | sidebarToggleGroupEnd
    | {
          key?: string
          value?: string
          type: 'caption'
      }
    | {
          key?: string
          value?: string
          type: 'divider'
      }
    | {
          key: string
          value: string
          type: 'select'
          options: string[]
      }
    | {
          key: string
          value: string
          type: 'text' | 'textarea' | undefined
          options?: string[]
      }

export function parseToggleSyntax(template: string) {
    try {
        if (!template) {
            return []
        }

        const keyValue: sidebarToggle[] = []

        const splited = template.split('\n')

        for (const line of splited) {
            const [key, value, type, option] = line.split('=')
            if (type === 'group' || type === 'groupEnd' || type === 'divider') {
                keyValue.push({
                    key,
                    value,
                    type,
                    children: [],
                })
            } else if (type === 'caption' && value) {
                keyValue.push({
                    key,
                    value,
                    type,
                })
            } else if (key && value) {
                keyValue.push({
                    key,
                    value,
                    type: type === 'select' || type === 'text' || type === 'textarea' ? type : undefined,
                    options: option?.split(',') ?? [],
                })
            }
        }

        return keyValue
    } catch (error) {
        console.error(error)
        return []
    }
}
