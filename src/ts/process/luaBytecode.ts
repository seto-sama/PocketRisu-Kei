import type { LuaApiHandler } from './luaCore.ts'
import { decorateFunction, LuaRawResult, type LuaEngine, type LuaFactory, type LuaThread } from 'wasmoon'

// wasmoon only loads source text; luaBytecode.test.ts fails if these internals change.
type LuaHeap = {
    HEAPU8: Uint8Array
    _malloc(size: number): number
    _free(pointer: number): void
    _lua_tolstring(L: number, index: number, length: number): number
    getValue(pointer: number, type: 'i32'): number
}
type BytecodeEngine = {
    callByteCode(loader: (thread: LuaThread) => void): Promise<unknown>
}

const MAX_ENTRIES = 64
const MAX_BYTES = 32 * 1024 * 1024
const compiled = new Map<string, Uint8Array>()
let compiledBytes = 0

function heapOf(thread: LuaThread): LuaHeap {
    return thread.lua.module as unknown as LuaHeap
}

function compile(engine: LuaEngine, load: (thread: LuaThread) => void): Uint8Array {
    const global = engine.global
    const thread = global.newThread()
    const threadIndex = global.getTop()
    try {
        load(thread)
        const { lua, address } = thread
        lua.lua_getglobal(address, 'string')
        lua.lua_getfield(address, -1, 'dump')
        lua.lua_pushvalue(address, 1)
        thread.assertOk(lua.lua_pcallk(address, 1, 1, 0, 0, null))
        return stackBytes(thread, -1, bytes => bytes.slice())
    } finally {
        global.remove(threadIndex)
    }
}

// Reads a Lua string without UTF-8 decoding; bytecode and chunk text may hold any bytes.
function stackBytes<T>(thread: LuaThread, index: number, read: (bytes: Uint8Array) => T): T {
    const heap = heapOf(thread)
    const lengthPointer = heap._malloc(4)
    try {
        const pointer = heap._lua_tolstring(thread.address, index, lengthPointer)
        // Read before allocating again: memory growth replaces HEAPU8.
        return read(heap.HEAPU8.subarray(pointer, pointer + heap.getValue(lengthPointer, 'i32')))
    } finally {
        heap._free(lengthPointer)
    }
}

function loadBytecode(thread: LuaThread, bytecode: Uint8Array): void {
    const heap = heapOf(thread)
    const pointer = heap._malloc(bytecode.length)
    try {
        // Read HEAPU8 after _malloc: memory growth replaces it.
        heap.HEAPU8.set(bytecode, pointer)
        thread.assertOk(thread.lua.luaL_loadbufferx(thread.address, pointer, bytecode.length, '=bytecode', 'b'))
    } finally {
        heap._free(pointer)
    }
}

function lookup(key: string): Uint8Array | undefined {
    const bytecode = compiled.get(key)
    if (bytecode) {
        compiled.delete(key)
        compiled.set(key, bytecode)
    }
    return bytecode
}

function remember(key: string, bytecode: Uint8Array): void {
    const previous = compiled.get(key)
    if (previous) {
        compiled.delete(key)
        compiledBytes -= previous.length
    }
    compiled.set(key, bytecode)
    compiledBytes += bytecode.length
    while (compiled.size > MAX_ENTRIES || compiledBytes > MAX_BYTES) {
        const [oldest, oldBytecode] = compiled.entries().next().value!
        compiled.delete(oldest)
        compiledBytes -= oldBytecode.length
    }
}

/** Runs source like engine.doString, reusing compiled code but never engine state. */
export function runLuaSource(engine: LuaEngine, source: string): Promise<unknown> {
    const key = `s${source}`
    let bytecode = lookup(key)
    if (!bytecode) {
        // Unnamed like doString, so error locations keep their current format.
        bytecode = compile(engine, thread => thread.loadString(source))
        remember(key, bytecode)
    }
    const loaded = bytecode
    return (engine as unknown as BytecodeEngine).callByteCode(thread => loadBytecode(thread, loaded))
}

// Byte-exact keys: windows-1252 decoding maps each byte to its own character.
const byteText = new TextDecoder('latin1')

function loadKey(thread: LuaThread): string {
    const name = stackBytes(thread, 2, bytes => byteText.decode(bytes))
    return `l${name.length}:${name}${stackBytes(thread, 1, bytes => byteText.decode(bytes))}`
}

const cachedLoad = decorateFunction(
    (thread: LuaThread) => {
        const bytecode = lookup(loadKey(thread))
        if (!bytecode) return new LuaRawResult(0)
        loadBytecode(thread, bytecode)
        return new LuaRawResult(1)
    },
    { receiveThread: true, receiveArgsQuantity: true },
)

const storeLoad = decorateFunction(
    (thread: LuaThread) => {
        remember(
            loadKey(thread),
            stackBytes(thread, 3, bytes => bytes.slice()),
        )
    },
    { receiveThread: true, receiveArgsQuantity: true },
)

// Only plain text chunks are cached; an env argument or any other form uses the original load.
const CACHED_LOAD = `
local rawload, cachedLoad, storeLoad = load, __cachedLoad, __storeLoad
local dump, byte, select, type = string.dump, string.byte, select, type
__cachedLoad, __storeLoad = nil, nil
function load(chunk, chunkname, mode, ...)
    if select('#', ...) > 0 or type(chunk) ~= 'string' or byte(chunk, 1) == 27
        or (chunkname ~= nil and type(chunkname) ~= 'string')
        or (mode ~= nil and mode ~= 't' and mode ~= 'bt') then
        return rawload(chunk, chunkname, mode, ...)
    end
    local name = chunkname or chunk
    local fn = cachedLoad(chunk, name)
    if fn then return fn end
    local err
    fn, err = rawload(chunk, name, mode)
    if not fn then return fn, err end
    storeLoad(chunk, name, dump(fn))
    return fn
end
`

// Wrapping a JS function for Lua is a large part of each engine's setup,
// so each API gets its JS function on first call; most scripts call few of them.
function lazyApis(names: readonly string[]): string {
    return `
local resolveApi = __resolveApi
__resolveApi = nil
for _, name in ipairs({ ${names.map(name => JSON.stringify(name)).join(', ')} }) do
    local api
    _G[name] = function(...)
        api = api or resolveApi(name)
        return api(...)
    end
end
`
}

export type LuaApis = ReadonlyMap<string, LuaApiHandler>

/** Declares the host APIs and makes Lua's load() reuse compiled chunks; run it before any script code. */
export async function prepareLuaEngine(engine: LuaEngine, apis: LuaApis): Promise<void> {
    engine.global.set('__cachedLoad', cachedLoad)
    engine.global.set('__storeLoad', storeLoad)
    engine.global.set('__resolveApi', (name: string) => apis.get(name))
    // Same API names every run, so this source hits the bytecode cache.
    await runLuaSource(engine, CACHED_LOAD + lazyApis([...apis.keys()]))
}

/** Mounts a module for `require` as bytecode, so each engine skips parsing it. */
export async function mountLuaModule(factory: LuaFactory, path: string, source: string): Promise<void> {
    await factory.mountFile(path, source)
    const engine = await factory.createEngine()
    try {
        // `require` loads `./<path>`; the same chunk name keeps its error locations.
        await factory.mountFile(
            path,
            compile(engine, thread => thread.loadFile(`./${path}`)),
        )
    } finally {
        engine.global.close()
    }
}
