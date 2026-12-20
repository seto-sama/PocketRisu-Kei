const makeStructureTool = history => ({
  type: 'function',
  name: 'read_structure',
  description:
    'Start at offset 0 and follow nextOffset. Edit values by exact key. Remove by info prefix. ' +
    'profile includes greetings, HTML/CSS. chat includes note, variables, fmIndex (-1 default). modules are enabled. cbs covers regex/triggers. settings uses stored units. ' +
    'presets lists read-only preset names by category. prompt includes the effective preset name. Use bindings.chat.prompt to switch the room’s preset. ' +
    'bindings.chat.* and bindings.default.* (global) take listed model/prompt/persona prefixes or empty to unbind. Aux requires separateAux. bindings.module.N controls model and scope (off/chat/card). toggles shows live and pinned values (0/1 or option index). ' +
    'rooms lists this card’s rooms. bookmarks lists labels and positions. message_index gives zero-based numbers newest first. memory_index maps Hypa summaries to message numbers. cache compares usage and prompt prefixes locally. Offsets for message_index, cache and history count messages.' +
    (history
      ? ' Use bookmark historyOffset for full text. history is newest first. Pair history.N.data edits with .translation if present. Generated images expose inlayIds. memory covers Hypa summaries.'
      : ''),
  strict: true,
  parameters: {
    type: 'object',
    properties: {
      section: {
        type: 'string',
        enum: [
          'profile',
          'chat',
          'bindings',
          'presets',
          'toggles',
          'bookmarks',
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
    required: ['section', 'offset'],
    additionalProperties: false,
  },
})

export const structureTool = makeStructureTool(false)
export const apiStructureTool = makeStructureTool(true)

export const editTool = {
  type: 'function',
  name: 'propose_edit',
  description:
    'Replace one field by its exact key. Send the full value as a string, including numbers and booleans. Rename card assets via assets.card.N.name and update their references in separate proposals.',
  strict: true,
  parameters: {
    type: 'object',
    properties: { target: { type: 'string' }, value: { type: 'string' } },
    required: ['target', 'value'],
    additionalProperties: false,
  },
}

export const patchTool = {
  type: 'function',
  name: 'propose_patch',
  description:
    'Patch one text field by its exact key. Prefer this for long text. Group all edits in order. Each find must match exactly once at that step.',
  strict: true,
  parameters: {
    type: 'object',
    properties: {
      target: { type: 'string' },
      edits: {
        type: 'array',
        items: {
          type: 'object',
          properties: { find: { type: 'string' }, replace: { type: 'string' } },
          required: ['find', 'replace'],
          additionalProperties: false,
        },
      },
    },
    required: ['target', 'edits'],
    additionalProperties: false,
  },
}

export const addTool = {
  type: 'function',
  name: 'propose_add',
  description:
    'JSON object string. lorebook (card) or local_lorebook (room) {comment,key,secondkey,content,alwaysActive,selective,useRegex,insertorder}, regex {comment,in,out,type,flag} (editinput/editoutput/editprocess/editdisplay/edittrans), trigger {comment,code} (Lua on cards without triggers), greeting {text}, persona {name,prompt,note}, variable {name,value} (CBS name without $), bookmark {index,name} (add/rename after message_index). ' +
    'character {name,desc,firstMessage,alternateGreetings,personality,scenario,exampleMessage,systemPrompt,defaultVariables,backgroundHTML,backgroundCSS}, module {name,description,namespace,backgroundEmbedding,enableInChat}. Both allow customModuleToggle, lua, lorebook[] and regex[]. ' +
    'chat {name,copyState,keepMessages,summary,summaryIndexes} opens a new room. copyState true copies state and last keepMessages (default 0) with bookmarks. summary (text) and summaryIndexes (numbers from memory_index) add always-active local lore. Source preserved. Propose last.',
  strict: true,
  parameters: {
    type: 'object',
    properties: {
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
    required: ['kind', 'value'],
    additionalProperties: false,
  },
}

export const messageActionTool = {
  type: 'function',
  name: 'propose_message_action',
  description:
    'Offer a local button for inclusive message_index numbers. summarize preselects Hypa V3 Manual Summarize, translate opens the translator, copy copies raw text. jump, overview, prompt and requestLog open a single message or its diagnostics (start=end). Never silently shorten a requested range.',
  strict: true,
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['summarize', 'translate', 'copy', 'jump', 'overview', 'prompt', 'requestLog'] },
      start: { type: 'integer', minimum: 0 },
      end: { type: 'integer', minimum: 0 },
    },
    required: ['action', 'start', 'end'],
    additionalProperties: false,
  },
}

export const importChatTool = {
  type: 'function',
  name: 'propose_import_chat',
  description:
    'After reading rooms, replace selected fields in the open room from rooms.N on this card. Use N as source. Both rooms keep their messages, memories and bookmarks. Use propose_add chat instead for a new destination.',
  strict: true,
  parameters: {
    type: 'object',
    properties: {
      source: { type: 'integer', minimum: 0 },
      fields: {
        type: 'array',
        items: {
          type: 'string',
          enum: ['note', 'scriptstate', 'localLore', 'modules', 'bindedPersona', 'fmIndex', 'firstMessageDisabled'],
        },
      },
    },
    required: ['source', 'fields'],
    additionalProperties: false,
  },
}

export const removeTool = {
  type: 'function',
  name: 'propose_remove',
  description:
    'Remove one item by its read_structure prefix. Supported targets are lorebook.card.N, lorebook.local.N, cbs.card.N, cbs.trigger.card.N, lua.card.N, profile.alternateGreetings.N, persona.N (unselected), chat.var.N and assets.card.N (detach only, check references first).',
  strict: true,
  parameters: {
    type: 'object',
    properties: { target: { type: 'string' } },
    required: ['target'],
    additionalProperties: false,
  },
}

export const imageTool = {
  type: 'function',
  name: 'propose_image',
  description:
    'Submit an image prompt and negative prompt for review. Use the requested style name from `presets style` verbatim or leave style empty if unspecified. With a preset, omit quality, art style and generic negative tags. ' +
    'Wrap each character’s tags as >>tags<<, or >>C5|tags<< to set a position (columns A-I, rows 1-9 from the top left). ' +
    'Either prompt can include a known tag bundle as ### Exact Name, also inside >>tags<<. ' +
    'If the user asks for reference presets, list their names from `presets reference` verbatim in references, otherwise leave it empty.',
  strict: true,
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string' },
      negative_prompt: { type: 'string' },
      orientation: { type: 'string', enum: ['portrait', 'landscape', 'auto'] },
      style: { type: 'string' },
      references: { type: 'array', items: { type: 'string' } },
    },
    required: ['prompt', 'negative_prompt', 'orientation', 'style', 'references'],
    additionalProperties: false,
  },
}

const makeSearchTool = (name, description) => ({
  type: 'function',
  name,
  description,
  strict: true,
  parameters: {
    type: 'object',
    properties: { query: { type: 'string' } },
    required: ['query'],
    additionalProperties: false,
  },
})

export const searchTool = makeSearchTool(
  'search_structure',
  'Find literal text across sections, ignoring case. Returns field keys and matching lines you can patch directly. In masked data, search for code, CBS or placeholders.',
)

export const imageTagTool = makeSearchTool(
  'search_image_tags',
  'Look up tag names in the bundled Danbooru autocomplete list when unsure of a tag. Search one partial tag name or Korean keyword per call. Use "###" to list personal tag bundle names or "### name" to search bundles by partial name.',
)

export const docsTool = {
  type: 'function',
  name: 'read_docs',
  description:
    'Look up CBS syntax and functions, Lua APIs, lorebook decorators, regex flags or trigger types. Use an empty query for an overview or filter CBS by name or description.',
  strict: true,
  parameters: {
    type: 'object',
    properties: {
      topic: { type: 'string', enum: ['cbs', 'lua', 'lorebook', 'regex', 'trigger'] },
      query: { type: 'string' },
    },
    required: ['topic', 'query'],
    additionalProperties: false,
  },
}

export const previewTool = {
  type: 'function',
  name: 'preview_text',
  description:
    'Preview CBS without saving. Leave find empty for CBS alone or supply find, replace and flags to run a regex before CBS as in editdisplay.',
  strict: true,
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string' },
      find: { type: 'string' },
      replace: { type: 'string' },
      flags: { type: 'string' },
    },
    required: ['text', 'find', 'replace', 'flags'],
    additionalProperties: false,
  },
}

export const auditTool = {
  type: 'function',
  name: 'audit_card',
  description:
    'Check the card, room and enabled modules for broken CBS blocks, invalid regex, missing assets and lorebook issues. Returns field keys. Excludes Lua.',
  strict: true,
  parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
}

export const activeLoreTool = {
  type: 'function',
  name: 'active_lorebook',
  description: 'List currently active lorebook entries with position, order, matched keywords and text excerpts.',
  strict: true,
  parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
}

// Offered only to unmasked providers whose model accepts images.
export const viewAssetTool = {
  type: 'function',
  name: 'view_asset',
  description: 'Open an image by its exact prefix from read_structure assets.',
  strict: true,
  parameters: {
    type: 'object',
    properties: { target: { type: 'string' } },
    required: ['target'],
    additionalProperties: false,
  },
}

export const viewInlayTool = {
  type: 'function',
  name: 'view_inlay',
  description:
    'Open a chat image with its saved prompt, negative prompt and seed when available. Use N from history.N as index and copy id from inlayIds or an inline marker in data.',
  strict: true,
  parameters: {
    type: 'object',
    properties: { index: { type: 'integer', minimum: 0 }, id: { type: 'string' } },
    required: ['index', 'id'],
    additionalProperties: false,
  },
}

const debug = [previewTool, activeLoreTool, auditTool]
const edit = [editTool, patchTool, addTool, importChatTool, messageActionTool]
export const assistantTools = [
  structureTool,
  searchTool,
  docsTool,
  ...debug,
  ...edit,
  removeTool,
  imageTagTool,
  imageTool,
]

const apiRemoveTool = {
  ...removeTool,
  description: removeTool.description + ' Removing history.N drops all swipes and keeps inlay files.',
}

export function apiToolGroups(vision) {
  return {
    edit: [...edit, apiRemoveTool],
    image: [imageTagTool, imageTool, ...(vision ? [viewAssetTool, viewInlayTool] : [])],
    debug,
    docs: [docsTool],
  }
}
