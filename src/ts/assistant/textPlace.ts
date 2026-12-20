// Where a text sits in a plain list, like the greetings, whose items have no identity to find them by.
export type TextPlace = { index: number; unique: boolean; length: number }

export const placeText = (list: unknown[], index: number): TextPlace => ({
  index,
  unique: list.indexOf(list[index]) === list.lastIndexOf(list[index]),
  length: list.length,
})

// A text that was unique is found wherever other changes moved it, unless an identical one appeared since.
// Any other text must still be at its index in a list of the same length.
export function findText(list: unknown[], text: unknown, { index, unique, length }: TextPlace) {
  if (!unique) return list.length === length && list[index] === text ? index : -1
  const at = list.indexOf(text)
  return at === list.lastIndexOf(text) ? at : -1
}
