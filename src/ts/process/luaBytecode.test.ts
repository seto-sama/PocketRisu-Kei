import { describe, expect, it } from 'vitest'
import { LuaFactory } from 'wasmoon'
import { mountLuaModule, patchLuaMarshaling, prepareLuaEngine, runLuaSource } from './luaBytecode'

const factory = new LuaFactory()
await patchLuaMarshaling(factory)

async function withEngine<T>(run: (engine: Awaited<ReturnType<LuaFactory['createEngine']>>) => Promise<T>): Promise<T> {
    const engine = await factory.createEngine({ injectObjects: true, enableProxy: false })
    try {
        return await run(engine)
    } finally {
        engine.global.close()
    }
}

describe('Lua bytecode', () => {
    it('reuses compiled code without carrying state between engines', async () => {
        const source = 'counter = (counter or 0) + 1\nfunction read() return counter end'
        for (let run = 0; run < 2; run++) {
            await withEngine(async engine => {
                await runLuaSource(engine, source)
                expect(engine.global.get('read')()).toBe(1)
            })
        }
    })

    it('reports errors at the same locations as source', async () => {
        const source = '\nlocal value = 1\nerror("synthetic failure")'
        const expected = await withEngine(engine =>
            engine.doString(source).then(
                () => '',
                error => error.message,
            ),
        )
        expect(expected).toContain(':3: synthetic failure')
        for (let run = 0; run < 2; run++) {
            await expect(withEngine(engine => runLuaSource(engine, source))).rejects.toThrow(expected)
        }
    })

    it('mounts required modules with their file error locations', async () => {
        await mountLuaModule(factory, 'synthetic.lua', 'return { fail = function() error("module failure") end }')
        await withEngine(async engine => {
            await expect(engine.doString('require("synthetic").fail()')).rejects.toThrow(
                './synthetic.lua:1: module failure',
            )
        })
    })

    it('reuses load() chunks without carrying state, keeping their error locations', async () => {
        const chunk = 'counter = (counter or 0) + 1\nresults = select("#", ...)\nerror("chunk failure")'
        for (let run = 0; run < 2; run++) {
            await withEngine(async engine => {
                await prepareLuaEngine(engine, new Map())
                await runLuaSource(engine, `ok, message = pcall(assert(load(${JSON.stringify(chunk)}, '@chunk', 't')))`)
                expect(engine.global.get('message')).toContain('chunk:3: chunk failure')
                expect(engine.global.get('counter')).toBe(1)
                // load() returns only the function, so assert() passes no extra argument.
                expect(engine.global.get('results')).toBe(0)
            })
        }
    })

    it('keeps load() failures and environments', async () => {
        await withEngine(async engine => {
            await prepareLuaEngine(engine, new Map())
            await runLuaSource(
                engine,
                `
                failed, message = load('return )', '=broken')
                scoped = load('return value', 'scoped', 't', { value = 'from env' })()
            `,
            )
            expect(engine.global.get('failed')).toBeNull()
            expect(engine.global.get('message')).toContain("broken:1: unexpected symbol near ')'")
            expect(engine.global.get('scoped')).toBe('from env')
        })
    })

    it('passes strings between JS and Lua byte for byte', async () => {
        await withEngine(async engine => {
            const text = '\uFEFFa\0한글😀'.repeat(2000)
            engine.global.set('text', text)
            await engine.doString('size, copy = #text, text .. ""')
            expect(engine.global.get('size')).toBe(new TextEncoder().encode(text).length)
            expect(engine.global.get('copy')).toBe(text)
        })
    })

    it('converts deeply nested tables in both directions', async () => {
        const nested = (depth: number): unknown => (depth ? [nested(depth - 1)] : 1)
        await withEngine(async engine => {
            await prepareLuaEngine(engine, new Map())
            const input = nested(40)
            engine.global.set('input', input)
            await runLuaSource(engine, 'copy = input')
            expect(engine.global.get('copy')).toEqual(input)
        })
    })
})
