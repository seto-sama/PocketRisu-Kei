export interface triggerscript {
    comment: string
    type: 'start' | 'manual' | 'output' | 'input' | 'display' | 'request'
    conditions: triggerCondition[]
    effect: triggerEffect[]
    lowLevelAccess?: boolean
    /** Runtime-only owner id attached by getModuleTriggers(). */
    moduleId?: string
}

type Compare = '=' | '!=' | '>' | '<' | '>=' | '<='
type ConditionOperator = Compare | 'null' | 'true'
type PromptLocation = 'start' | 'historyend' | 'promptend'
type None = Record<never, never>
type Text<K extends string> = Record<K, string>
type Source = 'var' | 'value'
/** Each field `x` comes with `xType`, telling whether `x` is a literal or a variable name. */
type Operand<K extends string, T = Source> = Text<K> & Record<`${K}Type`, T>
type Out = Text<'outputVar'>

export type triggerCondition =
    | { type: 'var' | 'value'; var: string; value: string; operator: ConditionOperator }
    | { type: 'exists'; value: string; type2: 'strict' | 'loose' | 'regex'; depth: number }
    | { type: 'chatindex'; value: string; operator: ConditionOperator }

export type triggerCode = { type: 'triggerlua'; code: string }

export type additonalSysPrompt = Record<PromptLocation, string>

type V1Fields = {
    setvar: { operator: '=' | '+=' | '-=' | '*=' | '/=' } & Text<'var' | 'value'>
    cutchat: Text<'start' | 'end'>
    modifychat: Text<'index' | 'value'>
    systemprompt: { location: PromptLocation } & Text<'value'>
    impersonate: { role: 'user' | 'char' } & Text<'value'>
    command: Text<'value'>
    extractRegex: Text<'value' | 'regex' | 'flags' | 'result' | 'inputVar'>
    showAlert: Text<'alertType' | 'value' | 'inputVar'>
    runtrigger: Text<'value'>
    stop: None
    sendAIprompt: None
    runImgGen: Text<'value' | 'negValue' | 'inputVar'>
    checkSimilarity: Text<'source' | 'value' | 'inputVar'>
    runLLM: Text<'value' | 'inputVar'>
    runAxLLM: Text<'value' | 'inputVar'>
}

type V2Fields = {
    v2Header: { code?: string }
    v2If: { condition: Compare; targetType: Source } & Text<'target' | 'source'>
    v2IfAdvanced: { condition: Compare | '≒' | '∋' | '∈' | '∌' | '∉' | '≡' } & Operand<'target' | 'source'>
    v2Else: None
    v2EndIndent: { endOfLoop?: boolean }
    v2Loop: None
    v2LoopNTimes: Operand<'value'>
    v2BreakLoop: None
    v2SetVar: { operator: '=' | '+=' | '-=' | '*=' | '/=' | '%=' } & Text<'var'> & Operand<'value'>
    v2DeclareLocalVar: Text<'var'> & Operand<'value'>
    v2Calculate: Operand<'expression'> & Out
    v2RunTrigger: Text<'target'>
    v2ConsoleLog: Operand<'source'>
    v2StopTrigger: None
    v2Comment: Text<'value'>
    v2Command: Operand<'value'>
    v2Wait: Operand<'value'>
    v2Random: Operand<'min' | 'max'> & Out
    v2Tokenize: Operand<'value'> & Out
    v2UpdateGUI: None
    v2UpdateChatAt: Text<'index'>
    v2StopPromptSending: None
    v2SystemPrompt: { location: PromptLocation } & Operand<'value'>

    v2CutChat: Operand<'start' | 'end'>
    v2ModifyChat: Operand<'index' | 'value'>
    v2Impersonate: { role: 'user' | 'char' } & Operand<'value'>
    v2GetLastMessage: Out
    v2GetLastUserMessage: Out
    v2GetLastCharMessage: Out
    v2GetFirstMessage: Out
    v2GetMessageAtIndex: Operand<'index'> & Out
    v2GetMessageCount: Out
    v2QuickSearchChat: { condition: 'loose' | 'strict' | 'regex' } & Operand<'value' | 'depth'> & Out

    v2SendAIprompt: None
    v2ImgGen: Operand<'value' | 'negValue'> & Out
    v2CheckSimilarity: Operand<'source' | 'value'> & Out
    v2RunLLM: { model: 'model' | 'submodel'; streaming?: boolean } & Operand<'value'> & Out

    v2ShowAlert: Operand<'value'>
    v2GetAlertInput: Operand<'display'> & Out
    v2GetAlertSelect: Operand<'display' | 'value'> & Out

    v2ModifyLorebook: Operand<'target' | 'value'>
    v2GetLorebook: Operand<'target'> & Out
    v2GetLorebookCount: Out
    v2GetLorebookEntry: Operand<'index'> & Out
    v2SetLorebookActivation: { value: boolean } & Operand<'index'>
    v2GetLorebookIndexViaName: Operand<'name'> & Out
    v2GetAllLorebooks: Out
    v2GetLorebookByName: Operand<'name'> & Out
    v2GetLorebookByIndex: Operand<'index'> & Out
    v2CreateLorebook: Operand<'name' | 'key' | 'content' | 'insertOrder'>
    v2ModifyLorebookByIndex: Operand<'index' | 'name' | 'key' | 'content' | 'insertOrder'>
    v2DeleteLorebookByIndex: Operand<'index'>
    v2GetLorebookCountNew: Out
    v2SetLorebookAlwaysActive: { value: boolean } & Operand<'index'>

    v2RegexTest: Operand<'value' | 'regex' | 'flags'> & Out
    v2ExtractRegex: Operand<'value' | 'regex' | 'flags' | 'result'> & Out
    v2ReplaceString: Operand<'source' | 'regex' | 'result' | 'replacement' | 'flags'> & Out
    v2GetCharAt: Operand<'source' | 'index'> & Out
    v2GetCharCount: Operand<'source'> & Out
    v2ToLowerCase: Operand<'source'> & Out
    v2ToUpperCase: Operand<'source'> & Out
    v2SetCharAt: Operand<'source' | 'index' | 'value'> & Out
    v2SplitString: Operand<'source'> & Operand<'delimiter', Source | 'regex'> & Out
    v2ConcatString: Operand<'source1' | 'source2'> & Out

    v2GetCharacterDesc: Out
    v2SetCharacterDesc: Operand<'value'>
    v2GetPersonaDesc: Out
    v2SetPersonaDesc: Operand<'value'>
    v2GetReplaceGlobalNote: Out
    v2SetReplaceGlobalNote: Operand<'value'>
    v2GetAuthorNote: Out
    v2SetAuthorNote: Operand<'value'>

    v2MakeArrayVar: Text<'var'>
    v2GetArrayVarLength: Text<'var'> & Out
    v2GetArrayVar: Text<'var'> & Operand<'index'> & Out
    v2SetArrayVar: Text<'var'> & Operand<'index' | 'value'>
    v2PushArrayVar: Text<'var'> & Operand<'value'>
    v2PopArrayVar: Text<'var'> & Out
    v2ShiftArrayVar: Text<'var'> & Out
    v2UnshiftArrayVar: Text<'var'> & Operand<'value'>
    v2SpliceArrayVar: Text<'var'> & Operand<'start' | 'item'>
    v2SliceArrayVar: Text<'var'> & Operand<'start' | 'end'> & Out
    v2GetIndexOfValueInArrayVar: Text<'var'> & Operand<'value'> & Out
    v2RemoveIndexFromArrayVar: Text<'var'> & Operand<'index'>
    v2JoinArrayVar: Operand<'var' | 'delimiter'> & Out

    v2MakeDictVar: Text<'var'>
    v2GetDictVar: Operand<'var' | 'key'> & Out
    v2SetDictVar: Operand<'var' | 'key' | 'value'>
    v2DeleteDictKey: Operand<'var' | 'key'>
    v2HasDictKey: Operand<'var' | 'key'> & Out
    v2ClearDict: Text<'var'>
    v2GetDictSize: Operand<'var'> & Out
    v2GetDictKeys: Operand<'var'> & Out
    v2GetDictValues: Operand<'var'> & Out

    v2GetDisplayState: Out
    v2SetDisplayState: Operand<'value'>
    v2GetRequestState: Operand<'index'> & Out
    v2SetRequestState: Operand<'index' | 'value'>
    v2GetRequestStateRole: Operand<'index'> & Out
    v2SetRequestStateRole: Operand<'index' | 'value'>
    v2GetRequestStateLength: Out
}

export type triggerEffectV1 = { [K in keyof V1Fields]: { type: K } & V1Fields[K] }[keyof V1Fields]
export type triggerEffectV2 = { [K in keyof V2Fields]: { type: K; indent: number } & V2Fields[K] }[keyof V2Fields]
export type triggerEffect = triggerEffectV1 | triggerCode | triggerEffectV2
