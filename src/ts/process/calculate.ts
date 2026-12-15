type VariableResolvers = {
    chat?: (key: string) => string
    global?: (key: string) => string
}

const operators = {
    '+': { precedence: 2, associativity: 'Left' },
    '-': { precedence: 2, associativity: 'Left' },
    '*': { precedence: 3, associativity: 'Left' },
    '/': { precedence: 3, associativity: 'Left' },
    '^': { precedence: 4, associativity: 'Left' },
    '%': { precedence: 3, associativity: 'Left' },
    '<': { precedence: 1, associativity: 'Left' },
    '>': { precedence: 1, associativity: 'Left' },
    '|': { precedence: 1, associativity: 'Left' },
    '&': { precedence: 1, associativity: 'Left' },
    '≤': { precedence: 1, associativity: 'Left' },
    '≥': { precedence: 1, associativity: 'Left' },
    '=': { precedence: 1, associativity: 'Left' },
    '≠': { precedence: 1, associativity: 'Left' },
    '!': { precedence: 5, associativity: 'Right' },
} as const

type Operator = keyof typeof operators

function evaluateOperators(expression: string): number {
    const stack: number[] = []
    const pending: Operator[] = []

    function apply(token: Operator) {
        const right = stack.pop() ?? 0
        const left = stack.pop() ?? 0
        switch (token) {
            case '+':
                stack.push(left + right)
                break
            case '-':
                stack.push(left - right)
                break
            case '*':
                stack.push(left * right)
                break
            case '/':
                stack.push(left / right)
                break
            case '^':
                stack.push(left ** right)
                break
            case '%':
                stack.push(left % right)
                break
            case '<':
                stack.push(left < right ? 1 : 0)
                break
            case '>':
                stack.push(left > right ? 1 : 0)
                break
            case '|':
                stack.push(left || right)
                break
            case '&':
                stack.push(left && right)
                break
            case '≤':
                stack.push(left <= right ? 1 : 0)
                break
            case '≥':
                stack.push(left >= right ? 1 : 0)
                break
            case '=':
                stack.push(left === right ? 1 : 0)
                break
            case '≠':
                stack.push(left !== right ? 1 : 0)
                break
            case '!':
                stack.push(right ? 0 : 1)
                break
        }
    }

    function pushOperator(token: Operator) {
        const { precedence, associativity } = operators[token]
        while (pending.length) {
            const top = operators[pending[pending.length - 1]].precedence
            if (top < precedence || (top === precedence && associativity === 'Right')) break
            apply(pending.pop()!)
        }
        pending.push(token)
    }

    function pushOperand(token: string) {
        const value = Number.parseFloat(token)
        if (value || token === '0') stack.push(value)
        else if (token === '-') pushOperator(token)
    }

    expression = expression.replace(/\s+/g, '')
    let start = 0
    for (let i = 0; i < expression.length; i++) {
        const token = expression[i] as Operator
        if (!Object.hasOwn(operators, token)) continue
        if (token === '-' && (i === 0 || Object.hasOwn(operators, expression[i - 1]) || expression[i - 1] === '('))
            continue
        pushOperand(expression.slice(start, i) || '0')
        pushOperator(token)
        start = i + 1
    }
    pushOperand(expression.slice(start) || '0')
    while (pending.length) apply(pending.pop()!)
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
