import { describe, expect, it } from 'vitest'
import { maskCss, maskFlags, maskHtml, maskPattern } from './displayMask'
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

it('round-trips mixed markup, hides strings and links selectors even when they are CSS keywords', () => {
  const session = new MaskSession(allow)
  const source = [
    '<style>/* private */ .grid #abc:hover { content: "private"; background: url("private.png"); color: #abc }</style>',
    '<div id="abc" class="grid" style="width: {{getvar::size}}%; margin-top: 1rem" data-private="private">',
    '<style>.toggle_panel #__icon {color:red}</style><span class="toggle_panel" id="__icon"></span>',
    '<!-- private --> <private-tag>private</private-tag> <img src=private.png />',
    '<span title="private > text">private $1 {{user}}</span></div>',
  ].join('\r\n')
  const masked = maskHtml(session, source)
  expect(masked).toContain('.' + session.name('grid') + ' #' + session.name('abc') + ':hover')
  expect(masked).toContain('color: #abc')
  expect(masked).toContain('class="' + session.name('grid') + '"')
  const panel = session.reference('toggle_panel')
  const icon = session.reference('__icon')
  expect(masked).toContain('.' + panel + ' #' + icon + ' {color:red}')
  expect(masked).toContain('class="' + panel + '" id="' + icon + '"')
  expect(masked).toContain('width: {{getvar::' + session.name('size') + '}}%; margin-top: 1rem')
  expect(masked).toContain('$1 {{user}}</span>')
  expect(masked).not.toMatch(/private|grid|size|png/)
  expect(unmask(session, masked).text).toBe(source)
})

it('keeps incomplete syntax reversible without exposing unrecognized content', () => {
  const session = new MaskSession(allow)
  for (const [mask, text] of [
    [maskHtml, '<div title="private > private {{getvar::private'],
    [maskCss, '.private { --private: 12private; /* private'],
    [maskPattern, '^(?:private|비공개)[A-Z]+\\s+\\(private\\)('],
    [maskFlags, 'gi<private>'],
  ] as const) {
    const masked = mask(session, text)
    expect(masked).not.toMatch(/private|비공개/)
    expect(unmask(session, masked).text).toBe(text)
  }
})

it('keeps replacement references inside nested CBS, including class conditions', () => {
  const session = new MaskSession({ cbsNames: new Set([...allow.cbsNames, 'path']) })
  const source =
    '<img class="box {{#if {{equal::$2::private}}}}active{{/if}}" src="{{path::$<token>}}">{{equal::{{data}}::$1}}'
  const shown = maskHtml(session, source)
  expect(shown).toContain('{{#if {{equal::$2::' + session.name('private') + '}}}}')
  expect(shown).toContain('{{path::$<' + session.name('token') + '>}}')
  expect(shown).toContain('{{equal::{{data}}::$1}}')
  expect(unmask(session, shown).text).toBe(source)
})

it('keeps CSS syntax around CBS and hides literal text in comments, strings and URLs', () => {
  const session = new MaskSession(allow)
  const conditional = '{{#if 1}}display:none{{/if}};color:{{#when::1}}red{{:else}}blue{{/when}}'
  expect(maskCss(session, conditional)).toBe(conditional)
  const source =
    '/* private {{user}} flex 37 */.a{content:"private {{getvar::title}} tail";background:url({{getvar::file}});gap:{{getvar::size}}px}'
  const shown = maskCss(session, source)
  expect(shown).toContain('{{user}}')
  expect(shown).toContain('{{getvar::' + session.name('title') + '}}')
  expect(shown).toContain('background:url({{getvar::' + session.name('file') + '}})')
  expect(shown).toContain('gap:{{getvar::' + session.name('size') + '}}px')
  expect(shown).not.toMatch(/private|tail|file|flex|37/)
  expect(unmask(session, shown).text).toBe(source)
})

it('links prefixed Lua keys and numeric CBS names without revealing them as literals', () => {
  const session = new MaskSession(allow)
  const source = '{{img::23}} {{#when::toggle::7}}{{getglobalvar::toggle_7}}{{/when}} {{setvar::23::23}}'
  const masked = maskCbs(session, source)
  const asset = session.name('23')
  const key = session.name('7')
  expect(masked).toContain('::' + asset + '}}')
  expect(masked).toContain('::toggle::' + key + '}}')
  expect(masked).toContain('::toggle_' + key + '}}')
  expect(masked).toContain('::' + asset + '::23}}')
  expect(unmask(session, masked).text).toBe(source)
  const lua = 'return "toggle_7", "stage"'
  const shown = maskLua(session, lua)
  expect(shown).toContain('"toggle_' + key + '"')
  expect(shown).toContain('"' + session.reference('__stage').slice(2) + '"')
  expect(unmask(session, shown).text).toBe(lua)
})
