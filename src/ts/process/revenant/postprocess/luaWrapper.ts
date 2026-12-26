export function wrapRevenantLua(code: string): string {
  return `
json = require 'json'

-- Parentheses keep a missing value as one nil, as json.decode returned.
function getChat(id, index)
    return (getChatMain(id, index, true))
end

function getFullChat(id)
    return getFullChatMain(id, true)
end

function getRecentChats(id, count)
    return getRecentChatsMain(id, count, true)
end

function setFullChat(id, value)
    setFullChatMain(id, json.encode(value))
end

function log(value)
    logMain(json.encode(value))
end

function getLoreBooks(id, search)
    return (getLoreBooksMain(id, search, true))
end

function loadLoreBooks(id)
    return json.decode(loadLoreBooksMain(id):await())
end

function LLM(id, prompt, useMultimodal, options)
    useMultimodal = useMultimodal or false
    options = options or {}
    return json.decode(LLMMain(id, json.encode(prompt), useMultimodal, json.encode(options)):await())
end

function axLLM(id, prompt, useMultimodal, options)
    useMultimodal = useMultimodal or false
    options = options or {}
    return json.decode(axLLMMain(id, json.encode(prompt), useMultimodal, json.encode(options)):await())
end

function getCharacterImage(id)
    return getCharacterImageMain(id):await()
end

function getPersonaImage(id)
    return getPersonaImageMain(id):await()
end

local editRequestFuncs = {}
local editDisplayFuncs = {}
local editInputFuncs = {}
local editOutputFuncs = {}

function listenEdit(type, func)
    if type == 'editRequest' then editRequestFuncs[#editRequestFuncs + 1] = func return end
    if type == 'editDisplay' then editDisplayFuncs[#editDisplayFuncs + 1] = func return end
    if type == 'editInput' then editInputFuncs[#editInputFuncs + 1] = func return end
    if type == 'editOutput' then editOutputFuncs[#editOutputFuncs + 1] = func return end
    error('Invalid edit listener type')
end

function hasEditListener(type)
    local funcs = type == 'editRequest' and editRequestFuncs
        or type == 'editDisplay' and editDisplayFuncs
        or type == 'editInput' and editInputFuncs
        or type == 'editOutput' and editOutputFuncs
        or {}
    return #funcs > 0
end

function getState(id, name)
    return (getStateMain(id, '__'..name))
end

function setState(id, name, value)
    setChatVar(id, '__'..name, json.encode(value))
end

function setStateChanged(id, name, value)
    return setChatVarChanged(id, '__'..name, json.encode(value))
end

function async(callback)
    return function(...)
        local co = coroutine.create(callback)
        local safe, result = coroutine.resume(co, ...)
        return Promise.create(function(resolve, reject)
            local checkresult
            local step = function()
                if coroutine.status(co) == 'dead' then
                    local send = safe and resolve or reject
                    return send(result)
                end
                safe, result = coroutine.resume(co)
                checkresult()
            end
            checkresult = function()
                -- Only a running coroutine can be waiting; probing a final table would convert it twice.
                if safe and coroutine.status(co) ~= 'dead' and result == Promise.resolve(result) then
                    result:finally(step)
                else step() end
            end
            checkresult()
        end)
    end
end

callListenMain = async(function(eventType, id, value, meta)
    if eventType == 'editDisplay' then
        local realValue = value
        for _, func in ipairs(editDisplayFuncs) do
            local output = func(id, realValue, meta)
            local outputType = type(output)
            if outputType == 'string' then
                realValue = output
            else
                print('Error: Lua editDisplay must return a string, received ' .. outputType)
            end
        end
        return realValue
    end

    local funcs = eventType == 'editRequest' and editRequestFuncs
        or eventType == 'editInput' and editInputFuncs
        or eventType == 'editOutput' and editOutputFuncs
        or {}
    for _, func in ipairs(funcs) do value = func(id, value, meta) end
    return value
end)

${code}
`
}
