import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'

// Avoid loading the entire icon barrel in each test file.
export function lucideIconImportsPlugin(): Plugin {
    const suffixed = new URL('node_modules/@lucide/svelte/dist/aliases/suffixed.js', import.meta.url)
    const iconFiles = new Map(
        readFileSync(suffixed, 'utf8')
            .matchAll(/default as (\w+)\s*\}\s*from\s*'\.\.\/icons\/([\w-]+)\.js'/g)
            .map(([, name, file]) => [name, file]),
    )
    return {
        name: 'lucide-icon-imports',
        enforce: 'pre',
        transform(code, id) {
            if (id.includes('/node_modules/') || !code.includes('@lucide/svelte')) return
            const result = code.replace(/import\s*\{([^}]*)\}\s*from\s*(['"])@lucide\/svelte\2;?/g, (statement, specifiers: string) => {
                const imports: string[] = []
                const rest: string[] = []
                for (const specifier of specifiers.split(',').map((s) => s.trim()).filter(Boolean)) {
                    const [name, local = name] = specifier.split(/\s+as\s+/)
                    const file = iconFiles.get(name)
                    if (file) imports.push(`import ${local} from '@lucide/svelte/icons/${file}';`)
                    else rest.push(specifier)
                }
                if (rest.length) imports.push(`import { ${rest.join(', ')} } from '@lucide/svelte';`)
                // Keep the statement's line count so stack traces still point at the right lines.
                return imports.join(' ') + '\n'.repeat(statement.split('\n').length - 1)
            })
            return result === code ? undefined : { code: result, map: null }
        },
    }
}
