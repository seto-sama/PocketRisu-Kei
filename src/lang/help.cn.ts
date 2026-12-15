export const helpCn = {
    tempature:
        '较低的数值会使角色更紧密地遵循提示词，但会使回应更制式与机械化。\n较高的数值则会增强角色的创意表现，但回应可能会变得不稳定。',
    frequencyPenalty: '较高的数值可以避免角色在个别回应中重复使用相同的词汇，但回应也更容易出现语义混乱。',
    presensePenalty: '较高的数值可以避免角色在整体对话中重复使用相同的词汇，但这也可能导致回答失去一致性和稳定性。',
    sdProvider: '图像生成提供者。',
    charDesc: '角色的简要描述。这会影响角色的回应方式。',
    charFirstMessage: '角色的初始消息，这会极大地影响角色的回应方式。',
    lorebook: '世界书（Lorebook）是由用户创建的 AI 辞典，只有当上下文中包含关键词时 AI 才能看到它。',
    loreName: '世界书的名称，不影响 AI。',
    loreActivationKey: '当上下文中包含任一关键词时，该条目将被激活，并激活相应的提示词。使用逗号分隔。',
    loreorder: '插入顺序越高，对模型的影响力越大。在激活大量条目时，也更不容易被截断。',
    regexScript:
        '正则表达式（Regex Script）是一个自定义工具，用于将符合条件的字符串由“IN”替换为“OUT”。\n\n有四种类型选项：\n\n- **修改输入（Modify Input）**：修改用户的输入内容\n\n- **修改输出（Modify Output）**：修改角色的输出内容\n\n- **修改请求数据（Modify Request Data）**：在当前聊天数据发送时进行修改\n\n- **修改显示（Modify Display）**：仅修改显示的文字，不更改聊天数据\n\n“IN”必须是一个不带标志（flags）的正则表达式，且开头和结尾不包含斜线。\n\n“OUT”是一个可以包含替换模式的字符串。这些替换模式如下：\n\n- $$\n\n  - 插入符号“$”\n\n- $&\n\n  - 插入匹配到的子字符串\n\n- $`\n\n  - 插入匹配子字符串前的部分\n\n- $1\n\n  - 插入第一个匹配群组，可以替换为其他数字（例如 2、3...）\n\n- $(name)\n\n  - 插入命名群组\n\n针对标志（flags），除了原生支持的标志之外，还可以使用下列专为高级用户设计的标志：\n\n- `<inject>`：将结果注入当前字符串中\n- `<move_top>`：将结果移到字符串的顶部\n- `<move_bottom>`：将结果移到字符串的底部\n- `<repeat_back>`：如果找不到匹配，则使用上一个匹配的结果\n- `<order n>`：设置结果的顺序，数值越高显示越靠前。“n”代表一个数字（例如 `<order 1>`）。如果未设置，默认为 0。\n- `<cbs>`：解析“IN”中的大括号语法\n\n若要与原生标志结合使用，可以像这样使用：`gi<cbs><move_top>`。',
    exampleMessage:
        '示范对话会影响角色的回应，但不会永久占用 Token。\n\n对话格式示例：\n\n```\n<START>\n{{user}}: hi\n{{char}}: hello\n<START>\n{{user}}: hi\nHaruhi: hello\n```\n\n```<START>``` 标记了一段新对话的开始。',
    creatorQuotes: '说明将显示在初始消息之上，用于向用户提供角色说明。此内容不会进入提示词中。',
    systemPrompt: '此字段不为空时，将替换设置中的主提示词为此内容。',
    chatNote: '这是一个强烈影响模型行为的备注，嵌入于当前聊天中，也称为记忆或 UJB。',
    personality: '对角色性格的简要描述。\n\n**不建议使用此字段，请填写在角色描述中。**',
    scenario: '对角色情境的简要描述。\n\n**不建议使用此字段，请填写在角色描述中。**',
    utilityBot: '激活后，将忽略主提示词、越狱提示词和其他提示词。适用于工具型机器人，而非用于角色扮演。',
    loreSelective: '激活选择性模式后，需同时匹配关键词与次要关键詞，方可激活该条目。',
    replaceGlobalNote: '此字段不为空时，将替换当前的全局备注为此内容。',
    backgroundHTML:
        '将 Markdown/HTML 注入到聊天画面的背景中。\n\n你也可以使用额外资源。例如，你可以使用 {{audio::<资源名称}} 作为背景音乐。\n\n此外，你还可以与额外资源搭配使用以下格式：\n - {{bg::<资源名称>}}：将资源设为背景。',
    additionalText:
        '只有当 AI 认为有必要时，才会将该段文本添加到角色描述中。你可以在此处放置较长的文本。使用双换行进内联容分隔。',
    topP: 'Top P 是内核采样（Nucleus Sampling）的概率阈值，模型只会考虑总概率质量达到 top_p 的 Token 结果。',
    sayNothing: '激活后，如果用户没有输入聊天内容，系统会自动填入 ’say nothing‘。',
    ccv3Format: '通常使用 CHARX-JPEG 或 CHARX 格式。',
    imageCompression: '激活后，在导出角色时会压缩略图片。如果动画图片无法显示，请尝试关闭此选项。',
    gptVisionQuality:
        '设置图像输入使用的细节级别或媒体分辨率。质量越高，越能识别细节，但会使用更多输入 Token，并可能增加延迟。',
    genTimes:
        '主回复生成的总次数。首次回复后会按顺序自动执行普通的重新生成操作。任一生成调用工具时会停止剩余的自动重新生成，自动重新生成也不会播放 TTS。数值越高，请求次数和费用越高。',
    requestretrys: '此选项用于设置请求失败时的重试次数。',
    triggerScript:
        '触发器（Trigger）是一个自定义脚本，在符合条件时执行。可用于修改聊天数据、执行命令、更改变量等。类型取决于触发时的情况，也可由按钮触发，如 {{button::Display::TriggerName}} 或带有 risu-trigger="<TriggerName>" 属性的 HTML 按钮。',
    combineTranslation:
        '激活后，将把被 HTML 标签分隔但属于同一句的文本合并后进行翻译，并在翻译结果上重新套用“修改显示”（Modify Display）。这有助于提高翻译的准确性。若激活此后接口出现异常，请关闭此选项并回报问题。',
    nickname: '设置后，将在聊天中以此昵称取代角色名称，并显示于 {{char}} 和 <char>。',
    useRegexLorebook: '激活后，世界书将改用正则表达式（Regex）搜索，而不再使用字符串匹配。格式为 /regex/flags。',
    customPromptTemplateToggle:
        '可在此处设置自定义提示词切换功能。使用 `<toggle variable>=<toggle name>` 格式，每行一个，例如：`cot=Toggle COT`。你可以在提示词中透过 `{{getglobalvar::toggle_<toggle variable>}}` 语法来使用这些切换功能，如：`{{getglobalvar::toggle_cot}}`。',
    defaultVariables:
        '可在此处设置自定义默认变量。使用 `<variable name>=<variable value>` 格式，每行一个。例如：`name=叡苏`，可在触发式和 CBS 变量中使用，如：`{{getvar::A}}`、`{{setvar::A::B}}` 或 `{{? $A + 1}}`。若提示词模板的默认变量与角色的默认变量名称相同，系统将使用角色的默认变量。',
    lowLevelAccess:
        '激活后，将开放需要高计算能力的功能，并允许通过角色中的触发式执行 AI 模型。除非确实需要这些功能，否则不要激活此选项。',
    v2GetAlertSelect: '选项以 | (管道符号) 分隔。',
    v2RegexTest: '若正则表达式匹配则返回 1，否则返回 0。',
    v2Calculate:
        '计算数学表达式，支持基本算术 (+, -, *, /, %, ^)、比较运算符 (<, >, <=, >=, =, !=)、逻辑运算符 (&&, ||, !)、用于优先级的括号，以及使用 $variableName 格式的变量替换。变量会自动转换为数字（若无效则默认为 0）。',
    namespace:
        '命名空间（Namespace）是模块的唯一标识符，用于防止模块冲突，并与默认和其他模块等进行交互。若不确定如何填写，建议留空。',
    moduleIntergration:
        '可在模块集成区域中输入模块的命名空间（Namespace）来激活模块。若要激活多个模块，可用逗号分隔，例如：`module1,module2,module3`。此功能便于高级用户通过默认敏捷运用模块。',
    customCSS: '自定义 CSS 样式。若出现问题，可使用 (Ctrl + .) 激活或禁用。',
    returnCSSError: '自定义 CSS 出现错误时，在对应的样式位置显示错误详情。',
    jsonSchema:
        'JSON Schema 将在 AI 模型支持时发送给模型。\n\n然而，由于 JSON Schema 学习难度较高，在叡苏中，你可以使用 TypeScript 接口的子集来代替 JSON Schema。叡苏将在运行时进行转换。例如，如果你想发送如下的JSON：\n\n```js\n{\n  "name": "叡苏", // name 必须是叡苏，\n  "age": 1, // age 必须是数字，\n  "icon": "slim", // icon 必须是 ’slim‘ 或 ’rounded‘\n  "thoughts": ["Good View!", "Lorem"] // thoughts 必须是字符串数组\n}\n```\n\n你可以使用以下 TypeScript 接口：\n\n```typescript\ninterface Schema {\n  name: string;\n  age: number;\n  icon: ’slim‘|’rounded‘\n  thoughts: string[]\n}\n```\n\n接口名称不重要。欲了解更多信息，请参阅 TypeScript 说明文档：https://www.typescriptlang.org/docs/handbook/interfaces.html 。要检查支持的 TypeScript 子集，请查看以下内容。<details><summary>支持的 TypeScript 子集</summary>\n\n支持的类型包括 `boolean`、`number`、`string` 和 `Array`。高级类型不被支持（如：单元类型、交集类型、联合类型、可选类型、字面量类型等），除了以下几种情况：\n\n        - 原始数据型别（Primitive Type）的数组（Array）：（如 `string[]`、`Array<boolean>`）\n        - 字符串之间的单值类型（Unit Types）：（例如 `’slim‘|’rounded‘`）\n\n        属性必须在同一内联定义。若一行中有多个属性，将会产生错误。属性和接口名称仅可使用拉丁字符，并在 ASCII 范围内。属性名称不得以单引号或双引号包裹。接口内部不支持嵌套。在定义属性的行中，不能包含 `{` 或 `}`。如果想使用更高级的类型，请使用 JSON Schema。\n        </details>',
    strictJsonSchema: '激活后，某些模型将严格遵循提供的 JSON Schema。若禁用，可能会忽略 JSON Schema。',
    extractJson:
        '此字段不为空时，将从回应中提取特定的 JSON 数据。例如：想从回应 `{"response": {"text": ["hello"]}}` 中提取 `response.text[0]`，可以填写 `response.text.0`。',
    translatorNote:
        '可在此处为每个角色添加独特的翻译提示，但仅适用于使用 Ax. 模型进行翻译。要激活此功能，请在语言设置中包含 `{{slot::tnote}}`。此功能不适用群组聊天。',
    chatHTML:
        '每个聊天插入的 HTML。\n\n可以使用CBS和特殊标签。\n- `<risutextbox>`：用于呈现文字的文本框\n- `<risuicon>`：用于显示用户或助理的头像\n- `<risubuttons>`：用于聊天编辑、翻译等图标按钮\n- `<risugeninfo>`：生成消息按钮。',
    systemContentReplacement: '若模型不支持系统提示词，将使用此格式替换系统提示词。',
    systemRoleReplacement: '若模型不支持系统角色，将使用此角色替换系统角色。',
    summarizationPrompt:
        '用于摘要的提示词。留空将使用默认提示。你还可以使用带有 {{slot}} 的 ChatML 格式来处理聊天数据。',
    translatorPrompt:
        '用于翻译的提示词。留空将使用默认提示。你还可以使用带有 {{slot}} 的 ChatML 格式表示目标语言：用 {{slot::content}} 表示内容，用 {{slot::tnote}} 表示翻译注释。',
    translateBeforeHTMLFormatting:
        '激活后，将在正则脚本和 HTML 格式化之前翻译文本。这可能减少 Token 数，但可能破坏格式。',
    autoTranslateCachedOnly: '如果在启用自动翻译的情况下启用，则仅会自动翻译用户之前已翻译过的消息。',
    comfyWorkflow:
        '输入 Comfy UI 的 API 工作流。您可以通过点击“工作流 > 导出 (API)”按钮在 Comfy UI 中获取您的 API 工作流。您还必须在工作流文本中放入 {{risu_prompt}}。{{risu_prompt}} 将被替换为 Risu 提供的提示词。',
    automaticCachePoint: '如果没有明确设置缓存点，则自动为最近最多 3 条用户消息指定缓存点。',
    promptInfoInsideChatDesc:
        '启用后，这会将提示预设信息存储在聊天元数据中。存储的数据包括预设名称、活动切换和提示文本。这可能会略微增加处理时间和存储使用量。',
    settingsCloseButtonSize: '调整设置窗口右上角关闭(X)按钮的大小。默认值为24。',
    hideAllImagesDesc: '隐藏机器人图标、机器人图片资源和RisuRealm封面图片。',
    embedding:
        "嵌入模型用于多个功能中的相似度搜索：\n\n- **长期记忆**: HypaV3 (启用 HypaMemory 时)\n- **附加文本**: 基于上下文匹配角色附加信息\n- **动态资产**: 当未找到精确匹配时查找相似的资产名称\n- **情感图片**: 当情感方式设置为 'embedding' 时\n- **触发脚本**: 触发脚本中的相似度条件\n- **文件附件**: 在 PDF/TXT/XML 附件中搜索",
    trashDesc: '删除的角色将移至垃圾桶，可选择还原或永久删除。删除的角色将在 3 天后自动永久删除。',
    popularityLevelDesc: '人气会随着下载量等增加。3.7 人气约等于 1 次下载。',
    font: '以所选字体显示界面。',
    customFont: '将字体文件放入 public/assets/fonts 文件夹，即可在所有设备上使用该字体显示界面。',
    hideRealm: '让主页的 RisuRealm 新角色区以折叠状态启动，以加快初始加载。',
    useAdditionalAssetsPreview: '显示角色额外资源（图片/视频/音频）列表时，同时显示预览。',
    unformatQuotes: '对引号括起来的内容应用斜体、颜色等格式。颜色可在颜色主题中设置。',
    blockquoteStyling: '将引号括起来的内容以带样式的设计渲染。',
    cornerBracketStyling: '将用直角引号等日式标点括起来的内容以带样式的设计渲染。',
    customQuotes: '将引号替换为其他字符。适用于强制使用日语、韩语引号等特定字符。',
    customQuotesDoubleLeading: '双引号开头使用的字符。例如：", “, 「, «',
    customQuotesDoubleTrailing: '双引号结尾使用的字符。例如：", ”, `」`, »',
    customQuotesSingleLeading: "单引号开头使用的字符。例如：', ‘, 『",
    customQuotesSingleTrailing: "单引号结尾使用的字符。例如：', ’, 』",
    modelPresetToolUseHelp: '允许此模型调用工具（MCP）。工具运行时会关闭流式传输。',
    chatLoadInitialPages:
        '打开聊天界面时初始渲染的最近聊天消息数量。数值越高，能立即显示更多历史，但打开长聊天时可能更卡。',
    chatLoadAdditionalPages:
        '每次向上滚动到顶部时额外渲染的旧聊天消息数量。数值越高，重复加载次数越少，但每次加载可能更重。',
}
