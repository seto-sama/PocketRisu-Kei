// Strict schemas list every property as required.
const object = properties => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})

const tool = (name, description, properties = {}) => ({
  type: 'function',
  name,
  description,
  strict: true,
  parameters: object(properties),
})

const makeListTool = history =>
  tool(
    'list',
    'List a section by field key, following nextOffset from 0. Large sections omit empty or false fields and cut long texts to …(length), which read opens. ' +
      'profile includes greetings, HTML/CSS. chat includes note, variables, fmIndex (-1 default). modules are the enabled ones. cbs covers regex/triggers. settings uses stored units. ' +
      'bindings.chat.* and bindings.default.* (global) take listed model/prompt/persona prefixes or empty to unbind. bindings.module.N controls model and scope (off/chat/card). toggles has live values and saved ones pinned to the room (0/1 or option index). ' +
      'message_index gives zero-based numbers. memory_index maps Hypa summaries to them. cache compares usage and prompt prefixes locally. Offsets of message_index, cache and history count messages from the newest.' +
      (history ? ' memory has the Hypa summaries. Edit history.N.translation along with .data if present.' : ''),
    {
      section: {
        type: 'string',
        enum: [
          'profile',
          'chat',
          'bindings',
          'presets',
          'toggles',
          'bookmarks',
          'characters',
          'rooms',
          'message_index',
          'memory_index',
          'cache',
          'modules',
          'cbs',
          'lua',
          'lorebook',
          'prompt',
          'persona',
          'assets',
          'settings',
          ...(history ? ['history', 'memory'] : []),
        ],
      },
      offset: { type: 'integer', minimum: 0 },
    },
  )

export const listTool = makeListTool(false)
export const apiListTool = makeListTool(true)

export const readTool = tool(
  'read',
  'Read items or fields in full by key, several at once: item prefixes (lorebook.card.2) or field keys (profile.desc). * matches any part after the section, as in lorebook.card.*.key. offset is 0, or the continueAt of one long text.',
  {
    keys: { type: 'array', items: { type: 'string' } },
    offset: { type: 'integer', minimum: 0 },
  },
)

export const targetTool = tool(
  'select_target',
  'Work on another card or room, which later keys and proposals then refer to. character is N of characters.N and room is N of its rooms.N, or -1 for the current card and its selected room. The user’s screen stays as it is, and each question starts at the card and room they have open.',
  { character: { type: 'integer', minimum: -1 }, room: { type: 'integer', minimum: -1 } },
)

export const editTool = tool(
  'propose_edit',
  'Replace the whole value of one field by key, after reading it in full. To rename a card asset, edit assets.card.N.name and the references to it.',
  { target: { type: 'string' }, value: { type: 'string' } },
)

export const patchTool = tool(
  'propose_patch',
  'Edit parts of one text field by key, even unread. Put all edits of a field in one call. They apply in order and each find must match exactly once.',
  {
    target: { type: 'string' },
    edits: {
      type: 'array',
      items: object({ find: { type: 'string' }, replace: { type: 'string' } }),
    },
  },
)

export const addTool = tool(
  'propose_add',
  'value is a JSON object string. lorebook (card) or local_lorebook (room) {comment,key,secondkey,content,alwaysActive,selective,useRegex,insertorder}, regex {comment,in,out,type,flag} (type is one or more of editinput,editoutput,editprocess,editdisplay,edittrans), trigger {comment,code} (Lua on cards without triggers), greeting {text}, persona {name,prompt,note}, variable {name,value} (CBS name without $), bookmark {index,name} (add/rename by message number). ' +
    'character {name,desc,firstMessage,alternateGreetings,personality,scenario,exampleMessage,systemPrompt,defaultVariables,backgroundHTML,backgroundCSS}, module {name,description,namespace,backgroundEmbedding,enableInChat}. Both allow customModuleToggle, lua, lorebook[] and regex[]. ' +
    'chat {name,copyState,keepMessages,summary,summaryIndexes} opens a new room. copyState true copies state and last keepMessages (default 0) with bookmarks. summary (text) and summaryIndexes (numbers from memory_index) add always-active local lore. Propose it last.',
  {
    kind: {
      type: 'string',
      enum: [
        'lorebook',
        'local_lorebook',
        'regex',
        'trigger',
        'greeting',
        'persona',
        'variable',
        'bookmark',
        'character',
        'module',
        'chat',
      ],
    },
    value: { type: 'string' },
  },
)

export const messageActionTool = tool(
  'propose_message_action',
  'Offer a button for an inclusive range of message_index numbers. summarize preselects Hypa V3 Manual Summarize, translate opens the translator, copy copies raw text. jump, overview, prompt and requestLog open one message or its diagnostics (start=end).',
  {
    action: { type: 'string', enum: ['summarize', 'translate', 'copy', 'jump', 'overview', 'prompt', 'requestLog'] },
    start: { type: 'integer', minimum: 0 },
    end: { type: 'integer', minimum: 0 },
  },
)

export const importChatTool = tool(
  'propose_import_chat',
  'Replace the chosen fields of the open room with those of rooms.N on this card, with N as source. Read rooms first.',
  {
    source: { type: 'integer', minimum: 0 },
    fields: {
      type: 'array',
      items: {
        type: 'string',
        enum: ['note', 'scriptstate', 'localLore', 'modules', 'bindedPersona', 'fmIndex', 'firstMessageDisabled'],
      },
    },
  },
)

export const removeTool = tool(
  'propose_remove',
  'Remove one item by prefix, after reading it: lorebook.card.N, lorebook.local.N, cbs.card.N, cbs.trigger.card.N, lua.card.N, profile.alternateGreetings.N, persona.N (unselected), chat.var.N or assets.card.N (detach only, check references first).',
  { target: { type: 'string' } },
)

export const imageTool = tool(
  'propose_image',
  'style is a name from `presets style`, or empty for the selected one. With a style, omit quality, art style and generic negative tags. ' +
    'Wrap each character’s tags as >>tags<<, or >>C5|tags<< to set a position (columns A-I, rows 1-9 from the top left). ' +
    'Prompts can include a tag bundle as ### Exact Name, also inside >>tags<<. ' +
    'references are names from `presets reference`, only if the user asks for them.',
  {
    prompt: { type: 'string' },
    negative_prompt: { type: 'string' },
    orientation: { type: 'string', enum: ['portrait', 'landscape', 'auto'] },
    style: { type: 'string' },
    references: { type: 'array', items: { type: 'string' } },
  },
)

export const searchTool = tool(
  'search',
  'Find lines across sections, ignoring case, by literal text or a JavaScript regex. keys limits the search as in read (*.content works too), or [] searches everywhere. Returns field keys and matching lines.',
  {
    query: { type: 'string' },
    regex: { type: 'boolean' },
    keys: { type: 'array', items: { type: 'string' } },
  },
)

export const imageTagTool = tool(
  'search_image_tags',
  'Search Danbooru tag names, one partial tag or Korean keyword per call. "###" lists personal tag bundles and "### name" searches them.',
  { query: { type: 'string' } },
)

export const docsTool = tool(
  'read_docs',
  'Look up CBS syntax and functions, Lua APIs, lorebook decorators, regex flags or trigger types. An empty query gives an overview. Others filter CBS functions.',
  {
    topic: { type: 'string', enum: ['cbs', 'lua', 'lorebook', 'regex', 'trigger'] },
    query: { type: 'string' },
  },
)

export const previewTool = tool(
  'preview_text',
  'Preview the CBS in text. With find, replace and flags, that regex runs first as in editdisplay. Otherwise leave them empty.',
  {
    text: { type: 'string' },
    find: { type: 'string' },
    replace: { type: 'string' },
    flags: { type: 'string' },
  },
)

export const auditTool = tool(
  'audit_card',
  'Check the card, room and enabled modules for broken CBS blocks, invalid regex, missing assets and lorebook issues. Excludes Lua.',
)

export const activeLoreTool = tool(
  'active_lorebook',
  'List active lorebook entries with position, order, matched keywords and excerpts.',
)

// Offered only to unmasked providers whose model accepts images.
export const viewAssetTool = tool('view_asset', 'Open an image by its prefix from the assets section.', {
  target: { type: 'string' },
})

export const viewInlayTool = tool(
  'view_inlay',
  'Open a chat image with its saved prompt, negative prompt and seed. index is N of history.N and id comes from inlayIds or an inline marker. Default to the latest relevant image.',
  { index: { type: 'integer', minimum: 0 }, id: { type: 'string' } },
)

// Offered only to unmasked providers, since the page shows what masking hides.
export const domTool = tool(
  'read_dom',
  'Inspect the rendered chat: HTML, rect (x, y, width, height) and the computed styles named in styles, for up to 5 elements matching a CSS selector. Classes from cards and modules gain an x-risu- prefix and their rules are scoped under .chattext.',
  { selector: { type: 'string' }, styles: { type: 'array', items: { type: 'string' } } },
)

export const assistantTools = [
  targetTool,
  listTool,
  readTool,
  searchTool,
  docsTool,
  previewTool,
  activeLoreTool,
  auditTool,
  editTool,
  patchTool,
  addTool,
  importChatTool,
  messageActionTool,
  removeTool,
  imageTagTool,
  imageTool,
]

// What API presets get: message access, the rendered page and, for models that accept images, the images themselves.
export function apiTools(vision) {
  const replaced = {
    [listTool.name]: apiListTool,
    [removeTool.name]: {
      ...removeTool,
      description: removeTool.description + ' Removing history.N drops all swipes and keeps inlay files.',
    },
  }
  return [
    ...assistantTools.map(tool => replaced[tool.name] ?? tool),
    domTool,
    ...(vision ? [viewAssetTool, viewInlayTool] : []),
  ]
}
