import { selectedFirstMessage } from '../process/selectedFirstMessage.ts'
import type { CBSRegistry } from '../cbs.ts'

export function registerCharacterCommands({
    registerFunction,
    registerReusable,
    getDatabase,
    getUserName,
    getTriggerId,
    getPersonaPrompt,
    risuChatParser,
    makeArray,
    structuredClone,
    getModuleLorebooks,
    getSelectedCharID,
    getChatPage,
}: CBSRegistry) {
    registerFunction({
        name: 'char',
        hint: "Returns the selected character's nickname or name, or botname in consistent-character mode.",
        callback: (str, matcherArg, _args, _vars) => {
            if (matcherArg.consistantChar) {
                return 'botname'
            }
            const db = getDatabase()
            const selectedChar = getSelectedCharID()
            const currentChar = db.characters[selectedChar]
            if (currentChar) {
                return currentChar.nickname || currentChar.name
            }
            if (matcherArg.chara) {
                if (typeof matcherArg.chara === 'string') {
                    return matcherArg.chara
                } else {
                    return matcherArg.chara.name
                }
            }
            return currentChar.nickname || currentChar.name
        },
        alias: ['bot'],
        preview: 'expression',
        description:
            'Returns the name or nickname of the current character/bot. In consistent character mode, returns "botname". For group chats, returns the group name.\n\nUsage:: {{char}}',
    })

    registerFunction({
        name: 'user',
        hint: "Returns the current user's name, or username in consistent-character mode.",
        callback: (str, matcherArg, _args, _vars) => {
            if (matcherArg.consistantChar) {
                return 'username'
            }
            return getUserName()
        },
        alias: [],
        preview: 'expression',
        description:
            'Returns the current user\'s name as set in user settings. In consistent character mode, returns "username".\n\nUsage:: {{user}}',
    })

    registerFunction({
        name: 'trigger_id',
        hint: "Returns the manual trigger's element ID, or null if none is available.",
        callback: (_str, _matcherArg, _args, _vars) => {
            const currentTriggerId = getTriggerId()
            return currentTriggerId ?? 'null'
        },
        alias: ['triggerid'],
        description:
            'Returns the ID value from the risu-id attribute of the clicked element that triggered the manual trigger. Returns "null" if no ID was provided.\n\nUsage:: {{trigger_id}}',
    })

    registerFunction({
        name: 'previouscharchat',
        hint: 'Returns the previous character message, falling back to the selected greeting.',
        callback: (str, matcherArg, _args, _vars) => {
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            const chat = selchar.chats[getChatPage(selchar)]
            let pointer = matcherArg.chatID !== -1 ? matcherArg.chatID - 1 : chat.message.length - 1
            while (pointer >= 0) {
                if (chat.message[pointer].role === 'char') {
                    return chat.message[pointer].data
                }
                pointer--
            }
            return selectedFirstMessage(selchar, chat.fmIndex)
        },
        alias: ['lastcharmessage'],
        description:
            'Returns the last message sent by the character in the current chat. Searches backwards from the current message position to find the most recent character message. If no character messages exist, returns the first message or selected alternate greeting.\n\nUsage:: {{previouscharchat}}',
    })

    registerFunction({
        name: 'previoususerchat',
        hint: 'Searches backward for a user message; falls back to the selected greeting when none is found.',
        callback: (str, matcherArg, _args, _vars) => {
            const chatID = matcherArg.chatID
            if (chatID !== -1) {
                const db = getDatabase()
                const selchar = db.characters[getSelectedCharID()]
                const chat = selchar.chats[getChatPage(selchar)]
                let pointer = chatID - 1
                while (pointer >= 0) {
                    if (chat.message[pointer].role === 'user') {
                        return chat.message[pointer].data
                    }
                    pointer--
                }
                return selectedFirstMessage(selchar, chat.fmIndex)
            }
            return ''
        },
        alias: ['lastusermessage'],
        description:
            'Returns the last message sent by the user in the current chat. Searches backwards from the current message position to find the most recent user message. Only works when chatID is available (not -1). Returns empty string if no user messages found.\n\nUsage:: {{previoususerchat}}',
    })

    registerFunction({
        name: 'personality',
        hint: 'Legacy field that always returns an empty string.',
        callback: () => '',
        alias: ['charpersona'],
        description:
            'Legacy character personality field. It is no longer included in requests and always returns an empty string.\n\nUsage:: {{personality}}',
    })

    registerFunction({
        name: 'description',
        hint: "Returns the selected character's parsed description.",
        callback: (str, matcherArg, _args, _vars) => {
            const db = getDatabase()
            const argChara = matcherArg.chara
            const achara = argChara && typeof argChara !== 'string' ? argChara : db.characters[getSelectedCharID()]
            return risuChatParser(achara.desc, matcherArg)
        },
        alias: ['chardesc'],
        description:
            'Returns the description field of the current character. The text is processed through the chat parser for variable substitution. Returns empty string for group chats.\n\nUsage:: {{description}}',
    })

    registerFunction({
        name: 'scenario',
        hint: 'Legacy field that always returns an empty string.',
        callback: () => '',
        alias: [],
        description:
            'Legacy character scenario field. It is no longer included in requests and always returns an empty string.\n\nUsage:: {{scenario}}',
    })

    registerFunction({
        name: 'exampledialogue',
        hint: 'Legacy field that always returns an empty string.',
        callback: () => '',
        alias: ['examplemessage', 'example_dialogue'],
        description:
            'Legacy example dialogue field. It is no longer included in requests and always returns an empty string.\n\nUsage:: {{exampledialogue}}',
    })

    registerFunction({
        name: 'persona',
        hint: 'Returns the parsed user persona prompt.',
        callback: (str, matcherArg, _args, _vars) => {
            return risuChatParser(getPersonaPrompt(), matcherArg)
        },
        alias: ['userpersona'],
        description:
            "Returns the user persona prompt text. The text is processed through the chat parser for variable substitution. This contains the user's character description/personality.\n\nUsage:: {{persona}}",
    })

    registerFunction({
        name: 'mainprompt',
        hint: 'Returns the parsed main prompt.',
        callback: (str, matcherArg, _args, _vars) => {
            const db = getDatabase()
            return risuChatParser(db.mainPrompt, matcherArg)
        },
        alias: ['systemprompt', 'main_prompt'],
        description:
            'Returns the main system prompt that provides instructions to the AI model. The text is processed through the chat parser for variable substitution.\n\nUsage:: {{mainprompt}}',
    })

    registerReusable({
        name: 'lorebook',
        hint: 'Returns character, chat, and module lorebook entries as a JSON array.',
        callback: (str, matcherArg, _args, _vars) => {
            const db = getDatabase()
            const argChara = matcherArg.chara
            const achara = argChara && typeof argChara !== 'string' ? argChara : db.characters[getSelectedCharID()]
            const selchar = db.characters[getSelectedCharID()]
            const chat = selchar.chats[getChatPage(selchar)]
            const characterLore = achara.globalLore ?? []
            const chatLore = chat.localLore ?? []
            const fullLore = characterLore.concat(chatLore, getModuleLorebooks())
            return makeArray(fullLore.map(entry => JSON.stringify(entry)))
        },
        alias: ['worldinfo'],
        description:
            "Returns all active lorebook entries as a JSON array. Combines character lorebook, chat-specific lorebook, and module lorebooks. Each entry is JSON.stringify'd.\n\nUsage:: {{lorebook}}",
    })

    registerFunction({
        name: 'userhistory',
        hint: 'Returns user messages as a JSON array of serialized message objects.',
        callback: (str, matcherArg, _args, _vars) => {
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            const chat = selchar.chats[getChatPage(selchar)]
            return makeArray(
                chat.message
                    .filter(v => {
                        return v.role === 'user'
                    })
                    .map(v => {
                        v = structuredClone(v)
                        v.data = risuChatParser(v.data, matcherArg)
                        return JSON.stringify(v)
                    }),
            )
        },
        alias: ['usermessages', 'user_history'],
        description:
            'Returns all user messages in the current chat as a JSON array. Each message object contains role, data, and other metadata. Data is processed through chat parser.\n\nUsage:: {{userhistory}}',
    })

    registerFunction({
        name: 'charhistory',
        hint: 'Returns character messages as a JSON array of serialized message objects.',
        callback: (str, matcherArg, _args, _vars) => {
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            const chat = selchar.chats[getChatPage(selchar)]
            return makeArray(
                chat.message
                    .filter(v => {
                        return v.role === 'char'
                    })
                    .map(v => {
                        v = structuredClone(v)
                        v.data = risuChatParser(v.data, matcherArg)
                        return JSON.stringify(v)
                    }),
            )
        },
        alias: ['charmessages', 'char_history'],
        description:
            'Returns all character messages in the current chat as a JSON array. Each message object contains role, data, and other metadata. Data is processed through chat parser.\n\nUsage:: {{charhistory}}',
    })

    registerFunction({
        name: 'jb',
        hint: 'Returns the parsed jailbreak prompt.',
        callback: (str, matcherArg, _args, _vars) => {
            const db = getDatabase()
            return risuChatParser(db.jailbreak, matcherArg)
        },
        alias: ['jailbreak'],
        description:
            'Returns the jailbreak prompt text used to modify AI behavior. The text is processed through the chat parser for variable substitution.\n\nUsage:: {{jb}}',
    })

    registerFunction({
        name: 'globalnote',
        hint: 'Returns the parsed global note.',
        callback: (str, matcherArg, _args, _vars) => {
            const db = getDatabase()
            return risuChatParser(db.globalNote, matcherArg)
        },
        alias: ['systemnote', 'ujb'],
        description:
            'Returns the global note (also called system note) that is appended to prompts. The text is processed through the chat parser for variable substitution.\n\nUsage:: {{globalnote}}',
    })

    registerFunction({
        name: 'authornote',
        hint: "Returns the parsed chat note or the prompt template's default author note.",
        callback: (str, matcherArg, _args, _vars) => {
            const db = getDatabase()
            const selchar = db.characters?.[getSelectedCharID()]
            const chat = selchar?.chats?.[getChatPage(selchar)]
            if (chat?.note) {
                return risuChatParser(chat.note, matcherArg)
            }
            const template = db.promptTemplate
            for (const v of template) {
                if (v.type === 'authornote' && v.defaultText) {
                    return risuChatParser(v.defaultText, matcherArg)
                }
            }
            return ''
        },
        alias: ['author_note'],
        description:
            "Returns the author's note for the current chat. Falls back to the default author's note text from the prompt template if the chat doesn't have a custom one. The text is processed through the chat parser for variable substitution.\n\nUsage:: {{authornote}}",
    })

    registerFunction({
        name: 'chatindex',
        hint: 'Returns the current chat message index as a string.',
        callback: (str, matcherArg, _args, _vars) => {
            return matcherArg.chatID.toString()
        },
        alias: ['chat_index'],
        description:
            'Returns the current message index in the chat as a string. -1 indicates no specific message context.\n\nUsage:: {{chatindex}}',
    })

    registerFunction({
        name: 'firstmsgindex',
        hint: 'Returns the selected first-message index as a string.',
        callback: (_str, _matcherArg, _args, _vars) => {
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            const chat = selchar.chats[getChatPage(selchar)]
            return chat.fmIndex.toString()
        },
        alias: ['firstmessageindex', 'first_msg_index'],
        description:
            'Returns the index of the selected first message/alternate greeting as a string. -1 indicates the default first message is used.\n\nUsage:: {{firstmsgindex}}',
    })

    registerFunction({
        name: 'blank',
        hint: 'Returns an empty string.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return ''
        },
        alias: ['none'],
        description:
            'Returns an empty string. Useful for clearing variables or creating conditional empty outputs.\n\nUsage:: {{blank}}',
    })
}

export function registerChatCommands({
    registerFunction,
    registerReusable,
    getDatabase,
    getChatVar,
    setChatVar,
    getGlobalChatVar,
    calcString,
    getSelectedCharID,
    getChatPage,
    getGenerationModelMetadata,
}: CBSRegistry) {
    registerFunction({
        name: 'br',
        hint: 'Returns a newline character.',
        callback: (_str, _matcherArg, _args, _vars) => {
            return '\n'
        },
        alias: ['newline'],
        description:
            'Returns a literal newline character (\\n). Useful for formatting text with line breaks in templates.\n\nUsage:: {{br}}',
    })

    registerReusable({
        name: 'model',
        hint: "Returns the selected model's internal ID.",
        callback: (_str, _matcherArg, _args, _vars) => {
            return getGenerationModelMetadata('model').internalId
        },
        alias: [],
        description:
            'Returns the ID/name of the currently selected AI model (e.g., "gpt-4", "claude-3-opus").\n\nUsage:: {{model}}',
    })

    registerReusable({
        name: 'axmodel',
        hint: "Returns the selected auxiliary model's internal ID.",
        callback: (_str, _matcherArg, _args, _vars) => {
            return getGenerationModelMetadata('submodel').internalId
        },
        alias: [],
        description:
            'Returns the currently selected sub/auxiliary model ID. Used for specialized tasks like embedding or secondary processing.\n\nUsage:: {{axmodel}}',
    })

    registerFunction({
        name: 'role',
        hint: 'Returns the current role from conditions, message context, or the supplied role.',
        callback: (str, matcherArg, _args, _vars) => {
            if (matcherArg.cbsConditions.chatRole) {
                return matcherArg.cbsConditions.chatRole
            }
            if (matcherArg.cbsConditions.firstmsg) {
                return 'char'
            }
            if (matcherArg.chatID !== -1) {
                const db = getDatabase()
                const selchar = db.characters[getSelectedCharID()]
                return selchar.chats[getChatPage(selchar)].message[matcherArg.chatID].role
            }
            return matcherArg.role ?? 'null'
        },
        alias: [],
        description:
            'Returns the role of the current message ("user", "char", "system"). Uses chatRole from conditions if available, "char" for first messages, or actual message role.\n\nUsage:: {{role}}',
    })

    registerFunction({
        name: 'isfirstmsg',
        hint: 'Returns 1 when the first-message condition is set, otherwise 0.',
        callback: (str, matcherArg, _args, _vars) => {
            if (matcherArg.cbsConditions.firstmsg) {
                return '1'
            }
            return '0'
        },
        alias: ['isfirstmessage'],
        description:
            'Returns "1" if the current context is the first message/greeting, "0" otherwise. Checks the firstmsg condition flag.\n\nUsage:: {{isfirstmsg}}',
    })

    registerFunction({
        name: 'jbtoggled',
        hint: 'Returns 1 if the jailbreak prompt is enabled, otherwise 0.',
        callback: (_str, _matcherArg, _args, _vars) => {
            const db = getDatabase()
            return db.jailbreakToggle ? '1' : '0'
        },
        alias: [],
        description:
            'Returns "1" if the jailbreak prompt is currently enabled/toggled on, "0" if disabled. Reflects the global jailbreak toggle state.\n\nUsage:: {{jbtoggled}}',
    })

    registerFunction({
        name: 'maxcontext',
        hint: 'Returns the maximum context setting as a string.',
        callback: (_str, _matcherArg, _args, _vars) => {
            const db = getDatabase()
            return db.maxContext.toString()
        },
        alias: [],
        description:
            'Returns the maximum context length setting as a string (e.g., "4096", "8192"). This is the token limit for the current model configuration.\n\nUsage:: {{maxcontext}}',
    })

    registerFunction({
        name: 'lastmessage',
        hint: 'Returns the content of the last chat message.',
        callback: (_str, _matcherArg, _args, _vars) => {
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            if (!selchar) {
                return ''
            }
            const chat = selchar.chats[getChatPage(selchar)]
            return chat.message[chat.message.length - 1].data
        },
        alias: [],
        description:
            'Returns the content/data of the last message in the current chat, regardless of role (user/char). Returns empty string if no character selected.\n\nUsage:: {{lastmessage}}',
    })

    registerFunction({
        name: 'lastmessageid',
        hint: "Returns the last chat message's zero-based index as a string.",
        callback: (_str, _matcherArg, _args, _vars) => {
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            if (!selchar) {
                return ''
            }
            const chat = selchar.chats[getChatPage(selchar)]
            return (chat.message.length - 1).toString()
        },
        alias: ['lastmessageindex'],
        description:
            'Returns the index of the last message in the chat as a string (0-based indexing). Returns empty string if no character selected.\n\nUsage:: {{lastmessageid}}',
    })

    registerFunction({
        name: 'tempvar',
        hint: "Returns a temporary variable's value, or an empty string if unset.",
        callback: (str, matcherArg, args, vars) => {
            return {
                text: vars[args[0]] ?? '',
                var: vars,
            }
        },
        alias: ['gettempvar'],
        description:
            "Gets the value of a temporary variable by name. Temporary variables only exist during the current script execution. Returns empty string if variable doesn't exist.\n\nUsage:: {{tempvar::variableName}}",
    })

    registerFunction({
        name: 'settempvar',
        hint: 'Sets a temporary variable and returns an empty string.',
        callback: (str, matcherArg, args, vars) => {
            vars[args[0]] = args[1]
            return {
                text: '',
                var: vars,
            }
        },
        alias: [],
        description:
            'Sets a temporary variable to the specified value. Temporary variables only exist during current script execution. Always returns empty string.\n\nUsage:: {{settempvar::variableName::value}}',
    })

    registerFunction({
        name: 'return',
        hint: 'Sets the script return value and force-return flag, then emits no text.',
        callback: (str, matcherArg, args, vars) => {
            vars['__return__'] = args[0]
            vars['__force_return__'] = '1'
            return {
                text: '',
                var: vars,
            }
        },
        alias: [],
        description:
            'Sets the return value and immediately exits script execution. Used to return values from script functions. Sets internal __return__ and __force_return__ variables.\n\nUsage:: {{return::value}}',
    })

    registerFunction({
        name: 'getvar',
        hint: 'Returns a chat variable, preferring a supplied override.',
        callback: (str, matcherArg, args, _vars) => {
            return matcherArg.variableOverrides?.chat?.[args[0]] ?? getChatVar(args[0])
        },
        alias: [],
        preview: 'chatVariable',
        description:
            "Gets the value of a persistent chat variable by name. Chat variables are saved with the chat and persist between sessions. Returns empty string if variable doesn't exist.\n\nUsage:: {{getvar::variableName}}",
    })

    registerFunction({
        name: 'calc',
        hint: 'Evaluates an expression and returns its result as a string.',
        callback: (str, matcherArg, args, _vars) => {
            return calcString(args[0]).toString()
        },
        alias: [],
        description:
            'Evaluates a mathematical expression and returns the result as a string. Supports basic arithmetic operations (+, -, *, /, parentheses).\n\nUsage:: {{calc::2+2*3}}',
    })

    registerFunction({
        name: 'addvar',
        hint: 'Adds to a chat variable when variable execution is enabled.',
        callback: (str, matcherArg, args, _vars) => {
            if (matcherArg.rmVar) {
                return ''
            }
            if (matcherArg.runVar) {
                setChatVar(args[0], (Number(getChatVar(args[0])) + Number(args[1])).toString())
                return ''
            }
            return null
        },
        alias: [],
        description:
            'Adds a numeric value to an existing chat variable. Treats the variable as a number, adds the specified amount, and saves the result. Only executes when runVar is true.\n\nUsage:: {{addvar::counter::5}}',
    })

    registerFunction({
        name: 'setvar',
        hint: 'Sets a chat variable when variable execution is enabled.',
        callback: (str, matcherArg, args, _vars) => {
            if (matcherArg.rmVar) {
                return ''
            }
            if (matcherArg.runVar) {
                setChatVar(args[0], args[1])
                return ''
            }
            return null
        },
        alias: [],
        description:
            'Sets a persistent chat variable to the specified value. Chat variables are saved with the chat and persist between sessions. Only executes when runVar is true.\n\nUsage:: {{setvar::variableName::value}}',
    })

    registerFunction({
        name: 'setdefaultvar',
        hint: 'Sets a chat variable only when its current value is empty or null.',
        callback: (str, matcherArg, args, _vars) => {
            if (matcherArg.rmVar) {
                return ''
            }
            if (matcherArg.runVar) {
                const currentValue = getChatVar(args[0])
                if (!currentValue || currentValue === 'null') {
                    setChatVar(args[0], args[1])
                }
                return ''
            }
            return null
        },
        alias: [],
        description:
            "Sets a chat variable to the specified value only if the variable doesn't already exist or is empty. Used for setting default values. Only executes when runVar is true.\n\nUsage:: {{setdefaultvar::variableName::defaultValue}}",
    })

    registerFunction({
        name: 'getglobalvar',
        hint: 'Returns a global chat variable, preferring a supplied override.',
        callback: (str, matcherArg, args, _vars) => {
            return matcherArg.variableOverrides?.global?.[args[0]] ?? getGlobalChatVar(args[0])
        },
        alias: [],
        preview: 'globalVariable',
        description:
            "Gets the value of a global chat variable by name. Global variables are shared across all chats and characters. Returns empty string if variable doesn't exist.\n\nUsage:: {{getglobalvar::variableName}}",
    })
}

export function registerHistoryCommands({
    registerFunction,
    getDatabase,
    risuChatParser,
    makeArray,
    structuredClone,
    getSelectedCharID,
    getChatPage,
}: CBSRegistry) {
    registerFunction({
        name: 'history',
        hint: 'Returns chat history as JSON, optionally prefixing each message with its role.',
        callback: (str, matcherArg, args, _vars) => {
            if (args.length === 0) {
                const db = getDatabase()
                const selchar = db.characters[getSelectedCharID()]
                const chat = selchar.chats[getChatPage(selchar)]
                return makeArray(
                    [
                        {
                            role: 'char',
                            data: selectedFirstMessage(selchar, chat.fmIndex),
                        },
                    ]
                        .concat(chat.message)
                        .map(v => {
                            v = structuredClone(v)
                            v.data = risuChatParser(v.data, matcherArg)
                            return JSON.stringify(v)
                        }),
                )
            }
            const db = getDatabase()
            const selchar = db.characters[getSelectedCharID()]
            const chat = selchar.chats[getChatPage(selchar)]
            return makeArray(
                chat.message.map(f => {
                    let data = ''
                    if (args.includes('role')) {
                        data += f.role + ': '
                    }
                    data += f.data
                    return data
                }),
            )
        },
        alias: ['messages'],
        description:
            'Returns chat history as a JSON array. With no arguments, returns full message objects. With "role" argument, prefixes each message with "role: ". Includes first message/greeting.\n\nUsage:: {{history}} or {{history::role}}',
    })
}
