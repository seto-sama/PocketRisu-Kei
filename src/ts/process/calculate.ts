type VariableResolvers = { chat?: (key: string) => string; global?: (key: string) => string }
const operators = {
  '+': { precedence: 2, apply: (a, b) => a + b },
  '-': { precedence: 2, apply: (a, b) => a - b },
  '*': { precedence: 3, apply: (a, b) => a * b },
  '/': { precedence: 3, apply: (a, b) => a / b },
  '%': { precedence: 3, apply: (a, b) => a % b },
  '^': { precedence: 4, apply: (a, b) => a ** b },
  '<': { precedence: 1, apply: (a, b) => Number(a < b) },
  '>': { precedence: 1, apply: (a, b) => Number(a > b) },
  '≤': { precedence: 1, apply: (a, b) => Number(a <= b) },
  '≥': { precedence: 1, apply: (a, b) => Number(a >= b) },
  '=': { precedence: 1, apply: (a, b) => Number(a === b) },
  '≠': { precedence: 1, apply: (a, b) => Number(a !== b) },
  '|': { precedence: 1, apply: (a, b) => a || b },
  '&': { precedence: 1, apply: (a, b) => a && b },
  '!': { precedence: 5, apply: (_, b) => Number(!b) },
} satisfies Record<string, { precedence: number; apply: (a: number, b: number) => number }>
type Operator = (typeof operators)[keyof typeof operators]
const byCode: Operator[] = new Array(1 + Math.max(...Object.keys(operators).map(s => s.charCodeAt(0))))
for (const [symbol, operator] of Object.entries(operators)) byCode[symbol.charCodeAt(0)] = operator

function evaluateOperators(expression: string): number {
  const stack: number[] = []
  const pending: Operator[] = []

  function pushOperator(operator?: Operator) {
    while (pending.length) {
      const top = pending[pending.length - 1]
      if (operator && (top.precedence < operator.precedence || (top === operator && operator === operators['!']))) break
      pending.pop()
      const right = stack.pop() ?? 0
      stack.push(top.apply(stack.pop() ?? 0, right))
    }
    if (operator) pending.push(operator)
  }

  if (/\s/.test(expression)) expression = expression.replace(/\s+/g, '')
  let start = 0
  let integer = 0
  for (let i = 0; i <= expression.length; i++) {
    const code = expression.charCodeAt(i)
    if (code >= 48 && code <= 57) {
      integer = 10 * integer + code - 48
      continue
    }
    const operator = i === expression.length ? undefined : byCode[code]
    if (
      i < expression.length &&
      (!operator || (operator === operators['-'] && (!i || byCode[expression.charCodeAt(i - 1)])))
    ) {
      integer = NaN
      continue
    }
    // Preserve parseFloat's rounding and partial parses outside short unsigned integers.
    const value = i - start <= 15 && !Number.isNaN(integer) ? integer : Number.parseFloat(expression.slice(start, i))
    if (!Number.isNaN(value)) stack.push(value)
    else if (i === start + 1 && expression[start] === '-') pushOperator(operators['-'])
    pushOperator(operator)
    start = i + 1
    integer = 0
  }
  return stack.pop() ?? 0
}

function numericVariable(value: string | undefined): string {
  const parsed = Number.parseFloat(value ?? '')
  return Number.isNaN(parsed) ? '0' : String(parsed)
}

function evaluateFlatExpression(text: string, resolvers: VariableResolvers): number {
  if (!/[$@]|&&|\|\||[<>!=]=|null/i.test(text)) return evaluateOperators(text)
  const normalized = text
    .replace(/\$([a-zA-Z0-9_]+)/g, (_whole, key: string) => numericVariable(resolvers.chat?.(key)))
    .replace(/@([a-zA-Z0-9_]+)/g, (_whole, key: string) => numericVariable(resolvers.global?.(key)))
    .replace(/&&/g, '&')
    .replace(/\|\|/g, '|')
    .replace(/<=/g, '≤')
    .replace(/>=/g, '≥')
    .replace(/==/g, '=')
    .replace(/!=/g, '≠')
    .replace(/null/gi, '0')
  return evaluateOperators(normalized)
}

export function calculateExpression(text: string, resolvers: VariableResolvers = {}): number {
  if (!text.includes('(')) return evaluateFlatExpression(text, resolvers)
  const levels = ['']
  for (const character of text) {
    if (character === '(') levels.push('')
    else if (character === ')' && levels.length > 1) {
      levels[levels.length - 2] += evaluateFlatExpression(levels.pop()!, resolvers)
    } else levels[levels.length - 1] += character
  }
  return evaluateFlatExpression(levels.join(''), resolvers)
}
