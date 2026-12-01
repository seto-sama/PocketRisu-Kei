#!/usr/bin/env node
/**
 * Usage:
 *   node scripts/check-help-keys.mjs           # exit 1 for missing keys
 *   node scripts/check-help-keys.mjs --strict  # exit 1 if any issue found
 *   node scripts/check-help-keys.mjs --json    # emit structured JSON
 */

import { readFile, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'

const ROOT = join(import.meta.dirname, '..')

const HELP_EN = 'src/lang/help.en.ts'
const HELP_KO = 'src/lang/help.ko.ts'
const SCAN_DIRS = ['src']
const SCAN_EXTS = ['.ts', '.svelte']
const LANG_DIR = join('src', 'lang')

const args = process.argv.slice(2)
const strict = args.includes('--strict')
const asJson = args.includes('--json')

// Top-level help entries use eight-space indentation; deeper lines may be string content.
function extractKeys(source) {
    const keys = new Set()
    const re = /^ {8}(?:"([^"]+)"|([A-Za-z_$][A-Za-z0-9_$]*))\s*:/
    for (const line of source.split('\n')) {
        const m = re.exec(line)
        if (!m) continue
        keys.add(m[1] ?? m[2])
    }
    return keys
}

const REFERENCE_PATTERNS = [
    /<Help[^>]*\bkey\s*=\s*['"]([^'"]+)['"]/g,
    /<Help[^>]*\bkey\s*=\s*\{\s*['"]([^'"]+)['"]\s*\}/g,
    /\bhelpKey\s*:\s*['"]([^'"]+)['"]/g,
    /\bhelp\s*=\s*['"]([^'"]+)['"]/g,
    /\blanguage\.help\.([A-Za-z_$][A-Za-z0-9_$]*)/g,
    /\bhelp[A-Z][A-Za-z]*\.([A-Za-z_$][A-Za-z0-9_$]*)/g,
]
// Mappings and helper arguments can pass keys indirectly. Matching literals suppress
// unused-key warnings, but may be unrelated and do not count as direct references.
const STRING_LITERAL = /['"`]([A-Za-z_$][A-Za-z0-9_$]*)['"`]/g

async function* walkSource(dir) {
    const entries = await readdir(dir, { withFileTypes: true })
    for (const e of entries) {
        const path = join(dir, e.name)
        if (e.isDirectory()) {
            if (['node_modules', '.svelte-kit', 'dist', 'build', '.git'].includes(e.name)) continue
            yield* walkSource(path)
        } else if (SCAN_EXTS.some((ext) => e.name.endsWith(ext))) {
            yield path
        }
    }
}

async function collectReferences() {
    /** @type {Map<string, Array<{file: string, line: number}>>} */
    const refs = new Map()
    const literals = new Set()
    for (const scanDir of SCAN_DIRS) {
        for await (const filePath of walkSource(join(ROOT, scanDir))) {
            const rel = relative(ROOT, filePath)
            const inLang = rel.startsWith(LANG_DIR)
            if (inLang && /[\\/]help\.[^\\/]+$/.test(rel)) continue
            const text = await readFile(filePath, 'utf8')
            if (!inLang) for (const [, literal] of text.matchAll(STRING_LITERAL)) literals.add(literal)
            for (const pattern of REFERENCE_PATTERNS) {
                pattern.lastIndex = 0
                let match
                while ((match = pattern.exec(text)) !== null) {
                    const key = match[1]
                    const upToMatch = text.slice(0, match.index)
                    const lineNo = upToMatch.split('\n').length
                    if (!refs.has(key)) refs.set(key, [])
                    refs.get(key).push({ file: rel, line: lineNo })
                }
            }
        }
    }
    return { refs, literals }
}

async function main() {
    const helpEnSrc = await readFile(join(ROOT, HELP_EN), 'utf8')
    const helpKoSrc = await readFile(join(ROOT, HELP_KO), 'utf8')

    const enKeys = extractKeys(helpEnSrc)
    const koKeys = extractKeys(helpKoSrc)
    const { refs, literals } = await collectReferences()

    const missing = []
    const dead = []
    const untranslated = []

    for (const [key, locations] of refs) {
        if (!enKeys.has(key)) missing.push({ key, locations })
    }

    for (const key of enKeys) {
        if (!refs.has(key) && !literals.has(key)) dead.push(key)
    }

    for (const key of enKeys) {
        if (!koKeys.has(key)) untranslated.push(key)
    }

    if (asJson) {
        const out = {
            counts: {
                enKeys: enKeys.size,
                koKeys: koKeys.size,
                referenced: refs.size,
                missing: missing.length,
                dead: dead.length,
                untranslated: untranslated.length,
            },
            missing,
            dead: dead.sort(),
            untranslated: untranslated.sort(),
        }
        console.log(JSON.stringify(out, null, 2))
    } else {
        console.log('=== Help Key Audit ===')
        console.log(`  help.en.ts keys:     ${enKeys.size}`)
        console.log(`  help.ko.ts keys:     ${koKeys.size}`)
        console.log(`  referenced in code:  ${refs.size}`)
        console.log()

        if (missing.length === 0) {
            console.log('✓ No missing keys (all scanned help references are defined).')
        } else {
            console.log(`✗ Missing keys (${missing.length}) — referenced in code but not defined in help.en.ts:`)
            for (const { key, locations } of missing.sort((a, b) => a.key.localeCompare(b.key))) {
                console.log(`    "${key}"`)
                for (const loc of locations.slice(0, 3)) {
                    console.log(`      ${loc.file}:${loc.line}`)
                }
                if (locations.length > 3) console.log(`      ... +${locations.length - 3} more`)
            }
        }
        console.log()

        if (dead.length === 0) {
            console.log('✓ No potentially unused keys.')
        } else {
            console.log(`⚠ Potentially unused keys (${dead.length}) — defined in help.en.ts, no source reference or matching string literal found:`)
            for (const k of dead.sort()) console.log(`    "${k}"`)
        }
        console.log()

        if (untranslated.length === 0) {
            console.log('✓ Korean translation is complete.')
        } else {
            console.log(`⚠ Untranslated keys (${untranslated.length}) — present in help.en.ts, missing in help.ko.ts:`)
            for (const k of untranslated.sort()) console.log(`    "${k}"`)
        }
    }

    const hasIssues = missing.length > 0 || (strict && (dead.length > 0 || untranslated.length > 0))
    process.exit(hasIssues ? 1 : 0)
}

main().catch((err) => {
    console.error('check-help-keys failed:', err)
    process.exit(2)
})
