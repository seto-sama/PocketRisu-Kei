function pages(value: unknown, fallback: number) {
  const count = Number(value)
  return Number.isFinite(count) && count >= 1 ? Math.floor(count) : fallback
}

export const initialChatLoadPages = (value: unknown) => pages(value, 30)
export const additionalChatLoadPages = (value: unknown) => pages(value, 15)
