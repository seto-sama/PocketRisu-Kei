import { describe, expect, it } from 'vitest'
import { MaskSession, maskCbs, maskLua, unmask } from './structureMask'

const allow = {
  cbsNames: new Set(['getvar', 'setvar', 'equal', 'slot', 'user']),
  luaNames: new Set(['getChatVar', 'onStart', 'id']),
}

describe('structureMask', () => {
  it('keeps CBS structure, hides prose and round-trips', () => {
    const session = new MaskSession(allow)
    const source = [
      '{{#if {{equal::{{getvar::mode}}::hidden value}}}}',
      '  <user> walks into the quiet room.',
      '  Second secret line, 3 times.',
      '{{:else}}{{set_var::mode::1}}{{/if}}',
      '{{// author note here}}{{? $count + 2}}',
    ].join('\n')

    const masked = maskCbs(session, source)

    expect(masked).toBe(
      [
        '{{#if {{equal::{{getvar::⟦V1⟧}}::⟦T2⟧}}}}',
        '  <user> ⟦T3⟧',
        '  ⟦T4⟧',
        '{{:else}}{{set_var::⟦V1⟧::1}}{{/if}}',
        '{{// ⟦T5⟧}}{{? ⟦V6⟧ + 2}}',
      ].join('\n'),
    )
    expect(unmask(session, masked).text).toBe(source)
  })

  it('masks tag names, block heads and closers outside the allowlist', () => {
    const session = new MaskSession(allow)
    const source = '{{private_tag}}{{private_tag::arg}}{{#private_block x}}y{{/private_block}}{{user}}'
    const masked = maskCbs(session, source)
    expect(masked).toBe('{{⟦V1⟧}}{{⟦V1⟧::⟦V2⟧}}{{#⟦V3⟧ ⟦V4⟧}}⟦V5⟧{{/⟦V3⟧}}{{user}}')
    expect(unmask(session, masked).text).toBe(source)
    expect(maskCbs(new MaskSession(), '{{user}}')).toBe('{{⟦V1⟧}}')
  })

  it('keeps block keywords in #each and #when', () => {
    const session = new MaskSession(allow)
    expect(maskCbs(session, '{{#each {{getvar::items}} as entry}}{{slot::entry}}{{/each}}')).toBe(
      '{{#each {{getvar::⟦V1⟧}} as ⟦V2⟧}}{{slot::⟦V2⟧}}{{/each}}',
    )
    expect(maskCbs(session, '{{#when::{{getvar::items}}::is::filled}}x{{/when}}')).toBe(
      '{{#when::{{getvar::⟦V1⟧}}::is::⟦V3⟧}}⟦V4⟧{{/when}}',
    )
  })

  it('masks Lua strings, comments and user identifiers, linking values shared with CBS', () => {
    const session = new MaskSession(allow)
    maskCbs(session, '{{getvar::mode}}')
    const source = [
      '-- explains the scene',
      'function onStart(id)',
      "  local private_name = getChatVar(id, \"mode\") .. 'a \\' quote'",
      '  local t = [==[long {{user}} body]==] --[[ block note ]]',
      '  if private_name == "" then return string.format("%d", 0x1F + 1e3) end',
      'end',
    ].join('\n')

    const masked = maskLua(session, source)

    expect(masked).toBe(
      [
        '-- ⟦T2⟧',
        'function onStart(id)',
        '  local ⟦V3⟧ = getChatVar(id, "⟦V1⟧") .. \'⟦T4⟧\'',
        '  local ⟦V5⟧ = [==[⟦V6⟧ {{user}} ⟦V7⟧]==] --[[ ⟦T8⟧ ]]',
        '  if ⟦V3⟧ == "" then return string.format("⟦V9⟧", 0x1F + 1e3) end',
        'end',
      ].join('\n'),
    )
    expect(unmask(session, masked).text).toBe(source)
  })

  it('keeps masking Lua strings continued across lines', () => {
    const session = new MaskSession(allow)
    const source = 'local s = "first part \\z\n   second part"\nreturn s'
    const masked = maskLua(session, source)
    expect(masked).toBe('local ⟦V1⟧ = "⟦T2⟧\n   ⟦T3⟧"\nreturn ⟦V1⟧')
    expect(unmask(session, masked).text).toBe(source)

    const crlf = 'local s = "first \\\r\nhidden words"'
    expect(maskLua(session, crlf)).toBe('local ⟦V1⟧ = "⟦T4⟧\r\n⟦T5⟧"')
    expect(unmask(session, maskLua(session, crlf)).text).toBe(crlf)
  })

  it('masks non-ASCII text outside a valid Lua string', () => {
    const session = new MaskSession(allow)
    const incomplete = 'local 이름 = "unterminated\n비공개 내용'
    const hidden = maskLua(session, incomplete)
    expect(hidden).not.toMatch(/[가-힣]/)
    expect(unmask(session, hidden).text).toBe(incomplete)
  })

  it('restores placeholders the assistant moved and reports unknown ones', () => {
    const session = new MaskSession(allow)
    maskCbs(session, 'opening line here\n{{getvar::mood}}')
    const edited = '{{#if {{getvar::⟦V2⟧}}}}⟦T1⟧{{/if}} ⟦T9⟧'

    expect(unmask(session, edited)).toEqual({
      text: '{{#if {{getvar::mood}}}}opening line here{{/if}} ⟦T9⟧',
      unknown: ['T9'],
    })
  })

  it('keeps short numbers readable but masks digit runs that may be personal', () => {
    const session = new MaskSession(allow)
    const source = '12\n-0.5\n5550100\n{{getvar::20000101}}'
    const masked = maskCbs(session, source)
    expect(masked).toBe('12\n-0.5\n⟦V1⟧\n{{getvar::⟦V2⟧}}')
    expect(unmask(session, masked).text).toBe(source)
    expect(maskLua(session, 'local n = 5550100 + 12')).toMatch(/^local ⟦V\d+⟧ = ⟦V1⟧ \+ 12$/)
  })

  it('masks everything after an unclosed tag', () => {
    const session = new MaskSession(allow)
    const source = 'plain words {{getvar::x'
    const masked = maskCbs(session, source)
    expect(masked).toBe('⟦T1⟧')
    expect(unmask(session, masked).text).toBe(source)
  })
})
