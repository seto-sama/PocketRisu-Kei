type TriggerText = string | [label: string, description: string]

export function triggerDescriptions<K extends string>(entries: Record<K, TriggerText>) {
  const result = {} as Record<K | `${K}Desc`, string>
  for (const key of Object.keys(entries) as K[]) {
    const text = entries[key]
    const [label, description] = typeof text === 'string' ? [text, text] : text
    result[key] = label
    result[`${key}Desc` as const] = description
  }
  return result
}
