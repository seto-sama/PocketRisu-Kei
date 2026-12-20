import { registerLuaCoreApis, registerLuaEffectApis } from '../process/luaCore'
import { wrapRevenantLua } from '../process/revenant/postprocess/luaWrapper'

// Functions a card defines and the runtime calls by name; they are not declared APIs.
export const LUA_CALLBACKS = [
  'onStart',
  'onInput',
  'onOutput',
  'onButtonClick',
  'onFormSubmit',
  'editDisplay',
  'editInput',
  'editOutput',
  'editRequest',
  'id',
  'encode',
  'decode',
]

let cached: { declared: string[]; prelude: { name: string; params: string }[]; globals: string[] } | null = null

// Names come from the same registrations the runtime uses, so the list never drifts from it.
export function luaApis() {
  if (cached) return cached
  const declared = new Set<string>()
  const collect = (name: string) => declared.add(name)
  // Registration only stores handlers; the adapters are never called here.
  registerLuaCoreApis(collect, () => null as never)
  registerLuaEffectApis(collect, () => null as never)
  const source = wrapRevenantLua('')
  const prelude = [...source.matchAll(/(?:^|\n)\s*function\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/g)].map(match => ({
    name: match[1],
    params: match[2].trim(),
  }))
  const globals = [...source.matchAll(/(?:^|\n)\s*(?:function\s+)?([A-Za-z_]\w*)\s*(?:\(|=)/g)].map(match => match[1])
  cached = { declared: [...declared], prelude, globals }
  return cached
}
