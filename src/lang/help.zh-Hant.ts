export const helpZhHant = {
    tempature:
        '較低的數值會使角色更緊密地遵循提示詞，但回應可能顯得生硬且機械化。\n較高的數值會增加創意表現，但角色回應也更容易變得不穩定',
    frequencyPenalty: '較高的數值可以減少單次回應中的重複用詞，但數值過高也可能使角色回應變得不穩定',
    presensePenalty: '較高的數值可以減少整體上下文中的重複用詞，但數值過高也可能使角色回應變得不穩定',
    sdProvider: '圖片生成供應商',
    charDesc: '角色的簡要描述。這會影響角色的回應方式',
    charFirstMessage: '角色的開局訊息，會大幅影響角色的回應方式',
    lorebook: 'Lorebook 是由使用者建立的條目資料庫。當上下文符合條目的啟用條件時，該條目的內容才會加入送給模型的提示詞',
    loreName: 'Lorebook 條目的名稱本身不會影響 AI 回應',
    loreActivationKey: '當上下文中包含任一啟用關鍵字時，該條目會被啟用並送入提示詞。請以逗號分隔多個關鍵字',
    loreorder: '插入順序越高，對模型的影響力越大。在啟動大量條目時，也更不容易被截斷。',
    regexScript:
        '正規表達式（Regex Script）是一個自訂工具，用於將符合條件的字串由 IN 替換為 OUT。\n\n有四種類型選項：\n\n- **修改輸入（Modify Input）**：修改使用者的輸入內容\n\n- **修改輸出（Modify Output）**：修改角色的輸出內容\n\n- **修改發送資料（Modify Request Data）**：修改發送給AI的對話資料\n\n- **修改顯示（Modify Display）**：僅修改顯示的文字，不更改發送內容\n\nIN 必須是不含旗標（flags）的正規表達式，且開頭和結尾不包含斜線。\n\nOUT 是一個可以包含替換模式的字串。這些替換模式如下：\n\n- $$\n\n  - 插入符號「$」\n\n- $&\n\n  - 插入匹配到的子字串\n\n- $`\n\n  - 插入匹配子字串前的部分\n\n- $1\n\n  - 插入第一個匹配群組，可以替換為其他數字（例如 2、3...）\n\n- $(name)\n\n  - 插入命名群組\n\n針對旗標（flags），除了原生支援的旗標之外，還可以使用下列專為進階使用者設計的旗標：\n\n- `<inject>`：將結果注入目前字串中\n- `<move_top>`：將結果移到字串的頂部\n- `<move_bottom>`：將結果移到字串的底部\n- `<repeat_back>`：如果找不到匹配，則使用上一個匹配的結果\n- `<order n>`：設定結果的順序，數值越高顯示越靠前。「n」代表一個數字（例如 `<order 1>`）。如果未設定，預設為 0。\n- `<cbs>`：解析 IN 中的大括號語法\n\n若要與原生旗標結合使用，可以像這樣使用：`gi<cbs><move_top>`。',
    exampleMessage:
        '示範對話會影響角色的回應，但不會永久佔用 Token。\n\n對話格式示例：\n\n```\n<START>\n{{user}}: hi\n{{char}}: hello\n<START>\n{{user}}: hi\nHaruhi: hello\n```\n\n```<START>``` 標記了一段新對話的開始。',
    creatorQuotes: '顯示在開局訊息上方的創作者留言，用來向使用者說明卡片資訊；此內容不會加入提示詞',
    systemPrompt: '此欄位有內容時，會取代設定中的主要提示詞',
    chatNote: '對模型行為有強烈影響的備註，嵌入於目前對話中，也稱為記憶或 UJB',
    personality: '角色性格的簡要描述。\n\n**不建議使用此欄位，請改寫在角色描述中**',
    scenario: '角色情境的簡要描述。\n\n**不建議使用此欄位，請改寫在角色描述中**',
    utilityBot: '啟用後會忽略主要提示詞、越獄提示詞與其他提示詞。適用於工具型 Bot，而非角色扮演',
    loreSelective: '啟用選擇性模式後，需同時匹配關鍵字與次要關鍵字，方可啟用該條目。',
    replaceGlobalNote: '此欄位有內容時，會以此內容取代目前的全域備註',
    backgroundHTML: '插入 HTML 與 CSS。可使用 CBS 設定條件、引用額外資源等。',
    additionalText:
        '系統會將內容依兩個換行分段，並根據目前對話進行相似度搜尋，選出最多 3 個最相關的段落加入角色描述。可在此放置較長內容',
    topP: 'Top P 是核取樣（nucleus sampling）的機率門檻。模型會依 Token 機率由高到低累加，取涵蓋至少 top_p 累積機率的最小 Token 集合，再從該集合中取樣',
    sayNothing: '啟用後，若沒有輸入任何文字，會自動輸入「say nothing」',
    ccv3Format: '一般建議使用 CHARX-JPEG 或 CHARX 格式。',
    imageCompression: '啟用後，匯出角色時會壓縮圖片。若動態圖片無法正常運作，請嘗試停用',
    gptVisionQuality:
        '設定圖片輸入使用的細節層級或媒體解析度。品質越高，越能辨識細節，但會使用更多輸入 Token，並可能增加延遲。',
    genTimes:
        '主回應生成的總次數。首次回應後會依序自動執行一般重新生成操作。任一生成呼叫工具時會停止剩餘的自動重新生成，且自動重新生成不會播放 TTS。數值越高，請求次數與費用越高。',
    requestretrys: '設定請求失敗時的重試次數。',
    triggerScript:
        'Trigger 腳本是在符合條件時執行的自訂腳本，可修改對話資料、執行指令、變更變數等；可用功能依觸發時機而異。也可透過 {{button::顯示文字::TriggerName}} 按鈕執行，或在 HTML 按鈕加入 `risu-trigger="<TriggerName>"` 屬性',
    combineTranslation:
        '啟用後，若同一句文字被 HTML 標籤拆開，會先合併後再翻譯，並在翻譯結果上重新套用「修改顯示」腳本。\n這有助於翻譯器產生正確譯文。\n若啟用後 UI 顯示異常，請關閉此選項並回報問題',
    nickname: '若設定暱稱，對話中的 {{char}} 或 <char> 會使用暱稱取代角色名稱',
    useRegexLorebook: '啟用後，Lorebook 搜尋會使用 Regex，而非字串比對。格式為 /regex/flags',
    customPromptTemplateToggle:
        '可在此自訂提示詞開關。格式為 `<toggle variable>=<toggle name>`，每行一組，例如 `cot=Toggle COT`。可在提示詞中以 `{{getglobalvar::toggle_<toggle variable>}}` 取得開關值，例如 `{{getglobalvar::toggle_cot}}`',
    defaultVariables:
        '可在此處設定自訂預設變數。使用 `<variable name>=<variable value>` 格式，每行一個。例如：`name=PocketRisu Kei`，可在觸發式和 CBS 變數中使用，如：`{{getvar::A}}`、`{{setvar::A::B}}` 或 `{{? $A + 1}}`。若提示詞模板的預設變數與角色的預設變數名稱相同，系統將使用角色的預設變數。',
    lowLevelAccess:
        '啟用後，可使用需要較高運算資源的功能，並允許透過 Trigger V2 或 Lua 呼叫 AI 模型等底層存取功能。除非確實需要，否則請勿啟用',
    v2GetAlertSelect: '選項以 |（pipe）字元分隔',
    v2RegexTest: 'Regex 比對成功時回傳 1，未符合則回傳 0',
    v2Calculate:
        '計算數學運算式，支援基本四則運算（+、-、*、/、%、^）、比較運算子（<、>、<=、>=、=、!=）、邏輯運算子（&&、||、!）、括號優先順序，以及使用 $variableName 格式代入變數。變數會自動轉成數字，無效值預設為 0',
    namespace:
        'Namespace 是模組的唯一識別名稱，用於避免模組之間發生衝突，也可供預設集與其他模組引用或互動。若不確定該填什麼，請留空',
    moduleIntergration:
        '可在模組整合區域中輸入模組的命名空間（Namespace）來啟用模組。若要啟用多個模組，可用逗號分隔，例如：`module1,module2,module3`。此功能可讓進階使用者配合預設提示詞靈活運用模組。',
    customCSS: '自訂 CSS 樣式。若設定造成問題，也可按 Ctrl + . 快速停用／啟用',
    returnCSSError: '自訂 CSS 發生錯誤時，會在對應的樣式位置顯示錯誤詳細資訊。',
    jsonSchema:
        'JSON Schema 將在 AI 模型支援時發送給模型。\n\n然而，由於 JSON Schema 的學習成本較高，在 PocketRisu Kei 中，您可以使用 TypeScript 介面的子集來代替 JSON Schema。PocketRisu Kei 將在運行時進行轉換。例如，如果您想發送如下的 JSON：\n\n```js\n{\n  "name": "PocketRisu Kei", // name 必須是 PocketRisu Kei，\n  "age": 1, // age 必須是數字，\n  "icon": "slim", // icon 必須是 ’slim‘ 或 ’rounded‘\n  "thoughts": ["Good View!", "Lorem"] // thoughts 必須是字串陣列\n}\n```\n\n您可以使用以下 TypeScript 介面：\n\n```typescript\ninterface Schema {\n  name: string;\n  age: number;\n  icon: ’slim‘|’rounded‘\n  thoughts: string[]\n}\n```\n\n介面名稱不重要。欲了解更多資訊，請參閱 TypeScript 說明文件：https://www.typescriptlang.org/docs/handbook/interfaces.html 。要檢查支援的 TypeScript 子集，請查看以下內容。<details><summary>支援的 TypeScript 子集</summary>\n\n支援的類型包括 `boolean`、`number`、`string` 和 `Array`。進階類型不被支援（如：單元類型、交集類型、聯合類型、可選類型、字面量類型等），除了以下幾種情況：\n\n        - 原始資料型別（Primitive Type）的陣列（Array）：（如 `string[]`、`Array<boolean>`）\n        - 字串之間的單值類型（Unit Types）：（例如 `’slim‘|’rounded‘`）\n\n        屬性必須在同一行內定義。若一行中有多個屬性，將會產生錯誤。屬性和介面名稱僅可使用拉丁字符，並在 ASCII 範圍內。屬性名稱不得以單引號或雙引號包裹。介面內部不支援巢狀。在定義屬性的行中，不能包含 `{` 或 `}`。如果想使用更進階的類型，請使用 JSON Schema。\n        </details>',
    strictJsonSchema: '啟用後，部分模型會嚴格遵循提供的 JSON Schema；停用時，模型可能忽略 JSON Schema',
    extractJson:
        '此欄位有內容時，會從回應中擷取指定 JSON 資料。例如，要從 `{"response": {"text": ["hello"]}}` 擷取 `response.text[0]`，可填入 `response.text.0`',
    translatorNote:
        '可在此處為每個角色加入獨特的翻譯備註，但僅適用於使用 Ax. 模型進行翻譯。要啟用此功能，請在語言設定中包含 `{{slot::tnote}}`。此功能不適用群組對話。',
    chatHTML:
        '插入每則對話的 HTML。\n\n可使用 CBS 與特殊標籤：\n- `<risutextbox>`：用來顯示文字的文字框\n- `<risuicon>`：user 或 assistant 的圖示\n- `<risubuttons>`：編輯、翻譯等對話操作按鈕\n- `<risugeninfo>`：生成資訊按鈕',
    systemContentReplacement:
        '模型不支援 system 身分時，會先用此格式改寫原本 system 訊息的內容，再以「system 身分替代值」指定的身分送出；`{{slot}}` 代表原始內容',
    systemRoleReplacement: '若模型不支援 system 身分，會改用此身分送出原本的 system 訊息',
    summarizationPrompt:
        '摘要時使用的提示詞。留空會使用預設提示詞。也可使用 ChatML 格式，並以 {{slot}} 代表對話資料。摘要輸出會以兩個換行（\n\n）切分成區塊，供相似度搜尋使用',
    translatorPrompt:
        '翻譯時使用的提示詞。留空會使用預設提示詞。也可使用 ChatML 格式，其中 {{slot}} 代表目標語言、{{slot::content}} 代表內容、{{slot::tnote}} 代表翻譯備註',
    translateBeforeHTMLFormatting:
        '啟用後，會在 Regex 腳本與 HTML 格式處理前先翻譯文字。這可能減少 Token 使用量，但也可能破壞格式',
    autoTranslateCachedOnly: '與自動翻譯同時啟用時，只會自動翻譯先前已有翻譯快取的訊息',
    comfyWorkflow:
        '填入 ComfyUI 的 API Workflow。可在 ComfyUI 按下「Workflow > Export (API)」匯出。Workflow 內容也必須包含 {{risu_prompt}}，Risu 會將它替換為實際提示詞',
    automaticCachePoint: '如果沒有明確設定快取點，則自動為最近最多 3 則使用者訊息指定快取點。',
    promptInfoInsideChatDesc:
        '啟用後會將提示詞預設集資訊存入對話中繼資料，包括預設集名稱、啟用中的開關與提示詞文字。可能略微增加處理時間與儲存空間用量',
    settingsCloseButtonSize: '調整設定視窗右上角關閉（X）按鈕大小。預設為 24',
    hideAllImagesDesc: '隱藏角色圖示、角色圖片資源與 RisuRealm 封面圖片',
    embedding:
        "嵌入模型用於多個功能中的相似度搜尋：\n\n- **長期記憶**: HypaV3 (啟用 HypaMemory 時)\n- **額外描述**: 基於上下文匹配角色附加資訊\n- **動態資源**: 當未找到精確匹配時尋找相似的資源名稱\n- **情緒立繪**: 當情緒方式設定為 'embedding' 時\n- **觸發式**: 觸發式中的相似度條件\n- **檔案附件**: 在 PDF/TXT/XML 附件中搜尋",
    reSummarizationPrompt:
        '使用批次編輯將多個已選摘要合併成一個摘要時使用的提示詞。留空則使用預設提示詞。摘要輸出會以兩個換行（\n\n）切分成區塊，供相似度搜尋使用',
    hypaV3MemoryTokensRatio: '提示詞中分配給長期記憶區塊 {{slot}} 的 Token 額度，占最大上下文長度的比例',
    hypaV3ExtraSummarizationRatio:
        '控制摘要要持續到多低的 Token 數才停止。設為 0 時，Token 降到最大上下文長度以下就停止；數值越高，會繼續進行更多摘要後才停止',
    hypaV3MaxChatsPerSummary: '建立單一摘要時最多包含的對話訊息數量',
    hypaV3QueryChatCount: '用於相似性搜尋的最近對話訊息數。較高的值，會讀取更多對話上下文來判斷相似性。',
    hypaV3RecentMemoryRatio: '分配給近期記憶的記憶 Token 比例。會從最新建立的摘要開始自動填入，直到分配額度用滿',
    hypaV3SimilarMemoryRatio:
        '分配給相似記憶的記憶 Token 比例。會依與近期對話的相似度分數由高至低填入摘要，直到分配額度用滿',
    hypaV3RandomMemoryRatio: '從尚未被其他類別選中的摘要中隨機填入',
    hypaV3PreserveOrphanedMemory:
        '啟用後，來源對話訊息已被刪除的摘要仍會保留；停用時，來源訊息已不存在的摘要會自動移除',
    hypaV3ProcessRegexScript: '啟用後，在 HypaV3 視窗重新生成摘要時，會先對輸入對話訊息套用 Regex 腳本',
    hypaV3DoNotSummarizeUserMessage:
        '啟用後，HypaV3 建立摘要時會略過使用者訊息；使用者訊息也不會計入每份摘要的最大訊息數',
    hypaV3EnableSimilarityCorrection:
        '啟用後，會額外使用近期對話摘要作為相似度搜尋的查詢內容。無法與實驗版 HypaMemory V3 搭配使用',
    hypaV3UseExperimentalImpl: '切換至實驗性的 HypaMemory V3 實作。這將啟用同時請求數設定並變更查詢方式。',
    hypaV3AlwaysToggleOn: '啟用後，選擇角色時會自動開啟 HypaMemory',
    hypaV3SummarizationMaxConcurrent: '可同時進行的摘要模型請求上限。僅在摘要模型設為「輔助模型」時生效',
    hypaV3EmbeddingMaxConcurrent: '相似度搜尋可同時進行的 Embedding 模型請求上限',
    inlayImageCompression: '啟用後，新嵌入圖片會依照下方設定壓縮；關閉後則以原始尺寸的無損 PNG 儲存。',
    inlayImageSize: '1K、2K、4K 分別限制為約 100 萬、400 萬及 1,600 萬像素；僅縮小超過限制的圖片並維持比例。',
    inlayImageFormat: '將嵌入圖片儲存為 WebP 或無損 PNG。',
    inlayImageLossy: '使用有損 WebP 壓縮；關閉後會儲存為無損 WebP。',
    inlayImageQuality: '設定有損 WebP 的品質；數值越高，檔案越大。',
    showModelInSidebar: '在側邊欄顯示目前 AI 模型名稱，方便快速確認',
    showPresetInSidebar: '在側邊欄顯示目前套用的提示詞預設集名稱，方便快速確認',
    showPersonaInSidebar: '在側邊欄顯示目前使用的使用者人設名稱，方便快速確認',
    disableToggleBinding: '顯示將切換值綁定至個別對話的功能。',
    keepSessionAlive: '播放人耳聽不見的音訊，讓分頁在背景中也能保持活躍。',
    scrollButtonType:
        '對話捲動按鈕的顯示方式。4 個按鈕會加入跳至頂部與底部的控制項；2 個按鈕僅保留上一則/下一則訊息導覽；停用則隱藏按鈕。',
    updatePopupGit: '請在 PocketRisu Kei 資料夾中執行，然後重新啟動伺服器。',
    updatePopupDocker: '請在包含 docker-compose.yml 的資料夾中執行。',
    remoteAccessDesc: '透過遠端存取連結，您可以從其他裝置連線至此 PocketRisu Kei 伺服器。',
    trashDesc: '刪除的角色將移至垃圾桶，您可選擇還原或永久刪除。垃圾桶內的資料將於 3 天後自動永久刪除。',
    popularityLevelDesc: '人氣會隨著下載量等增加。3.7 人氣約等於 1 次下載。',
    font: '以所選字型顯示介面。',
    customFont: '將字型檔案放入 public/assets/fonts 資料夾，即可在所有裝置上使用該字型顯示介面。',
    hideRealm: '讓首頁的 RisuRealm 新角色區以摺疊狀態啟動，以加快初始載入。',
    useAdditionalAssetsPreview: '顯示角色額外資源（圖片/影片/音訊）清單時，同時顯示預覽。',
    unformatQuotes: '對引號括住的內容套用斜體、顏色等格式。顏色可在色彩主題中設定。',
    blockquoteStyling: '將引號括住的內容以帶樣式的設計呈現。',
    cornerBracketStyling: '將以直角引號等日式標點括住的內容以帶樣式的設計呈現。',
    customQuotes: '將引號替換為其他字元。適合用來強制使用日文、韓文引號等特定字元。',
    customQuotesDoubleLeading: '雙引號開頭使用的字元。例如：", “, 「, «',
    customQuotesDoubleTrailing: '雙引號結尾使用的字元。例如：", ”, `」`, »',
    customQuotesSingleLeading: "單引號開頭使用的字元。例如：', ‘, 『",
    customQuotesSingleTrailing: "單引號結尾使用的字元。例如：', ’, 』",
    modelPresetToolUseHelp: '允許此模型呼叫工具（MCP）。工具執行時會關閉串流傳輸。',
    shakeGestureConfirm: '執行搖動操作前會先詢問確認。',
    trashAutoDeleteSchedule:
        '適用於角色與伺服器雲端硬碟的垃圾桶。項目移入垃圾桶達指定天數後會永久刪除。輸入 0 可停用自動刪除。',
    usageEntryTokens:
        '輸入顯示為總輸入量（快取讀取 | 快取建立），輸出顯示為總輸出量（推理）。未建立快取時僅顯示讀取量。',
    translationCacheSearchLimit: '每次載入 100 筆翻譯快取，最新的排在前面。搜尋範圍涵蓋所有快取的原文與譯文。',
    translationDialogClearAfterConfirm: '將譯文附加至訊息輸入框後，清空翻譯輸入框。',
    translationDialog: '翻譯輸入的文字。翻譯完成後，選擇「確認」將結果附加至對話輸入框。',
    banCharacterset: '若回應包含所選字元集中的任何字元，就自動重新生成。',
    animaArtistTagCompatibility:
        '啟用後，會將 Anima／ComfyUI 繪師標籤從 `(@name:0.6)` 轉為 NovelAI 的 `0.6::artist:name::` 格式，傳送至 ComfyUI 時則轉回原格式。',
    descBrowserNotification: '回應完成時顯示瀏覽器通知。',
    descMessageSound: '回應完成時播放音效。',
    descTranslateSound: '翻譯完成時播放音效。',
    loreActivationMode:
        '鏈結圖示表示依啟用關鍵字正常觸發。按左鍵切換為太陽，讓此條目一律啟用。按右鍵切換為月亮，要求啟用關鍵字與次要關鍵字都相符。再次點選目前的圖示可恢復一般觸發方式。',
    regexOrder: '排序值越高的 Regex 腳本越先執行。',
    legacySettings: '這些提示詞已停用，請求中不會包含它們。',
    promptTemplateTokens:
        '顯示格式為 `parsed(raw)`。\n\n- **parsed**：處理 CBS 後的 Token 數。`{{char}}` 與 `{{user}}` 會替換為固定的佔位名稱。\n- **raw**：處理 CBS 前的原始文字 Token 數。\n\n僅計算直接寫在提示詞模板中的文字，不含請求時才填入的角色描述、Lorebook、作者備註內容、全域備註替換內容與對話記錄。',
    insertAssetPrompt: '在預設的全域備註結尾加入資源輸出指示與圖片清單。需有全域備註區塊。',
    assetPrompt: '僅在開啟「插入資源提示詞」時插入此提示詞。',
    assetStyle: '設定透過資源提示詞插入的資源如何顯示。靜態會保留圖片完整比例，動態則預設收合，游標停留時展開。',
    additionalAssets:
        '隨角色或模組附帶的圖片、影片和音訊檔。可在對話訊息、 Regex 腳本和背景嵌入中，用 {{image::name}}、{{video::name}} 或 {{audio::name}} 等標籤依名稱顯示。',
    disableGlobalLorebookRecursiveScanning:
        '關閉 Lorebook 遞迴掃描。若角色個別設定啟用了遞迴掃描，會優先採用角色設定。',
    inlayCompressAllDesc: '依目前的壓縮設定重新儲存所有內嵌圖片。',
    showModuleSidebar: '在側邊欄顯示模組選擇按鈕，方便快速存取。',
    outputRepetitionDetection: '相同輸出重複達指定次數時，自動取消請求。',
    chatLoadInitialPages:
        '開啟對話畫面時，最初顯示的近期訊息數量。數值越高可立即顯示更多歷史紀錄，但開啟長對話時負擔也會增加',
    chatLoadAdditionalPages:
        '每次捲動到頂端時額外載入並顯示的舊訊息數量。數值越高可減少重複載入次數，但每次載入的負擔也會增加',
    additionalParamsHelp: '每行一項。支援 `key=value`、`key=json::{...}`、`header::Name=value`、`key={{none}}`。',
    tokenizerOverrideHelp: '用於計算 Token。保留「自動」即可使用設定檔建議值。',
    onboarding:
        '開場引導像一份簡短表單，讓使用者在對話前選擇選項。每個答案都會存為對話變數，可用 `{{getvar::name}}` 或觸發器讀取。\n\n完成或略過前，對話會顯示可開啟引導的橫幅。之後也能從對話選單重新開啟。\n\n**表單**模式可建立選擇題與文字題。多選答案會存為 JSON 陣列。\n\n**HTML** 模式可自訂版面，支援 CBS、額外資源和 `<style>`，並套用與對話訊息相同的過濾規則。為元素加上 `risu-change-var-name="varname"` 和 `risu-change-var-value="value"`，點選時即可設定變數，該元素也會加上 `selected` 類別。對於 `<input>`、`<select>` 和 `<textarea>`，變數會跟隨輸入值。按下「完成」才會儲存選擇，因此引導內的 `{{getvar::name}}` 等 CBS 顯示的是開啟前的值。',
    hypaPresetIntegration:
        '輸入 HypaMemory 預設集名稱，將此提示詞預設集連結至其摘要設定。名稱會區分大小寫與空白。若有同名預設集，則選擇清單中的第一個。',
    presetSendPastChatsAsSystem:
        '以系統角色傳送過往的使用者與助理訊息，並在訊息內容前加上 `user:` 或 `assistant:` 以保留原始角色。',
    personaModuleBinding: '只有使用此處所選人設的對話才會啟用此模組。',
    chatModulesInfo: '可為此對話啟用或停用模組。右鍵點選或長按啟用按鈕，也能為此角色啟用模組。',
    globalCustomCSS: '切換主題後仍會生效的全域自訂 CSS。',
    presetEnableJsonSchema: '將下方結構描述傳送給支援 JSON Schema 的模型，以限制回應格式。',
    autoTranslateLastOutputOnly:
        '開啟自動翻譯後，只有最後一則助理訊息的主要 Unicode 書寫系統與介面語言不同時，才會自動翻譯該訊息。',
    preloadChatImagesDesc: '預先載入附近的內嵌圖片及其他對話圖片，避免捲動時版面跳動。停用後由瀏覽器延遲載入。',
    keiClipboard:
        'Ctrl+C／Ctrl+X 會將內容放入伺服器上的專用剪貼簿，取代系統剪貼簿。\n在行動裝置上以雙指點按可開啟 Keiboard。\n開啟隱私保護模式時會一併啟用，關閉該模式後會還原原本的設定。',
    disableMobileBackNavigation: '避免在行動裝置上因瀏覽器返回按鈕或手勢而誤離目前分頁。部分瀏覽器離開前會要求確認。',
    hypaV3SummaryChunkSeparator: '用來將摘要切成多個區塊、供相似度搜尋使用的 Regex',
    toggleHypaMemory:
        '設定此對話是否使用 HypaMemory（長期記憶）。\n\n- 開啟後，上下文填滿時會自動將過往訊息摘要存入長期記憶，後續回應會取用相關摘要。\n- 關閉後，超出上下文視窗的訊息會直接截斷，不會傳送給模型。\n\n此設定按對話儲存，獨立於角色預設值，不影響同一角色的其他對話。摘要行為可在預設的 HypaV3 中調整。',
    promptPresetParams:
        '此對話透過模型預設集發出主請求時，目前提示詞預設集的取樣參數（溫度、Top P、懲罰等）會覆寫模型預設集的參數。\n\n- 僅適用於此對話的主模型請求，不含子模型或輔助模型。\n- 僅覆寫模型預設集支援的參數。輸出 Token 上限與思考設定一律由模型預設集決定。\n- 在模型預設集的自訂本文或額外參數中明確指定的值仍有最高優先權。',
    confirmReroll: '重新生成訊息前先要求確認',
    confirmMessageDelete: '選擇訊息刪除操作後要求確認。停用後會直接執行選取的操作。',
    showPreviousChatSwipeButtons:
        '顯示舊有重新生成訊息與替代開場白的滑動切換按鈕。較舊的訊息可切換現有版本或刪除選取的版本，但不顯示重新生成按鈕。',
    sendKeyPC: '設定電腦上用哪個按鍵送出訊息',
    sendKeyMobile: '設定行動裝置上的訊息送出方式',
    fixedChatTextarea: '將對話輸入框固定在畫面底部，捲動時仍維持原位',
    clickToEdit: '點選對話訊息後立即進入編輯模式',
    enableBlockPartialEdit: '滑鼠移到訊息中的段落／區塊上時，顯示各區塊的編輯控制項',
    showInputActionBar: '在多行文字欄位底部顯示工具列，提供複製、重設與展開至編輯器等按鈕',
    enableDragPartialEdit: '允許只編輯在訊息中拖曳選取的文字',
    botSettingAtStart: '每次啟動應用程式時自動開啟「Bot 設定」頁面',
    showMenuChatList: '直接在側邊選單中顯示目前角色的對話清單',
    goCharacterOnImport: '匯入角色卡後自動切換至該角色',
    sideMenuRerollButton: '在對話側邊選單顯示重新生成按鈕',
    localActivationInGlobalLorebook:
        '在角色 Lorebook 條目顯示「在此對話中一律啟用」選項。開啟後，即使關鍵字不符，條目也會在此對話持續啟用。',
    requestInfoInsideChat: '允許在對話區域顯示 LLM 請求資訊，例如送出的提示詞與 Token 數',
    stickyChatToolbar: '捲動對話時保持工具列和請求資訊可見。',
    bulkEnabling: '在 Lorebook 編輯器中顯示可一次啟用或停用多個條目的按鈕',
    showTranslationLoading: '串流翻譯時逐步顯示譯文。未使用串流時保持原文可見。關閉此選項會模糊訊息，直到翻譯完成。',
    showTranslationWithSource:
        '在每段原文下方顯示譯文，台詞則在譯文後以括號附上原文。未翻譯部分顯示原文，HTML 內的短標籤只顯示譯文。右鍵點選翻譯按鈕可單獨切換該則訊息的顯示方式。',
    autoScrollToNewMessage: '收到新訊息時自動捲動至該訊息',
    newMessageButtonStyle: '停用「新訊息」按鈕，或設定顯示位置與方式。',
    createFolderOnBranch: '從對話建立分支時自動建立資料夾，將原對話與分支對話歸在一起',
    hamburgerButtonBottom: '將漢堡選單按鈕移到側邊欄底部',
    hideLeftBarCollapseButton: '在窄螢幕上隱藏用於收合左側角色網格欄的按鈕。',
    loreBookDepth:
        '搜尋 Lorebook 啟用關鍵字時，從最新訊息往前檢查幾則訊息。`0` 代表停用搜尋；數值越高越能檢查較舊的訊息，但也可能啟用不必要的條目。（0–20）',
    loreBookToken: '單次回應中 Lorebook 條目可使用的 Token 上限。超過時會先刪減優先順序較低的條目。',
    assetMaxDifference: '比對資源名稱時允許的差異。值越高，比對越寬鬆，但也越容易選錯資源。通常建議使用預設值。',
    useServerDriveForFileImport:
        '載入檔案時開啟伺服器雲端硬碟。關閉時會開啟裝置的檔案瀏覽器，仍可右鍵點選載入檔案的按鈕來開啟伺服器雲端硬碟。',
    privacyGuardIdleLock: '持續未操作達指定時間後，返回密碼輸入畫面。',
    pluginStorageWarningThreshold:
        '啟動時若外掛儲存總量達此門檻就會發出警告（1 MB = 1,000,000 位元組）。只儲存在此瀏覽器，下次載入頁面時生效。預設為 256 MB。留空可停用，設為 0 則一律顯示。此值並非實測的記憶體上限。',
    claude1HourCaching:
        '使用 Claude 的 1 小時提示詞快取 TTL，而不是預設的 5 分鐘。重複上下文可進一步降低成本，但 1 小時快取的計價方式不同',
    claudeBatching:
        '使用 Claude Batch API 批次處理請求。成本較低，但不會立即收到回應，可能需要數分鐘到數小時；較適合背景工作',
    rememberToolUsage: '將工具使用結果保留在對話中，讓之後的回應可以參照。關閉時，工具結果只會當作一次性資料',
    simplifiedToolUse: '以較簡化、適合在對話中閱讀的格式顯示工具呼叫結果。原始工具輸出過長或雜訊過多時可啟用',
    unrecommendedNewGoogleTrans: '實驗性選項，將翻譯請求端點改為 Google 翻譯行動版網頁。',
    themePresets:
        '將目前的「顯示與音訊」設定（版面、顏色／字型、大小、音效開關等）儲存為預設集並快速切換。目前使用中的預設集會自動同步下方設定的變更；點選後可開啟預設集清單，進行新增、切換、重新命名或刪除',
    theme: '整體對話版面主題',
    waifuWidth: 'Waifulike 主題的對話區域寬度。',
    standardChatWidth: 'PocketRisu Standard 主題的對話卡片最大寬度。',
    colorScheme: 'Risu UI 全域使用的配色',
    darkMode:
        '自訂調色盤使用深色背景時請開啟，淺色背景時請關閉。使用預設或高對比文字色彩時，開啟會讓對話本文呈淺色，關閉則呈深色。浮動通知背景與色票邊框也會改變。主色按鈕文字在開啟時使用白色色調，關閉時使用黑色色調。調色盤與自訂文字色彩不受影響。',
    textColor: '訊息文字配色主題',
    UISize: '全域 UI 縮放比例',
    lineHeight: '訊息文字的行高',
    iconSize: '角色／使用者人設圖示大小',
    textAreaSize: '角色、Lorebook、提示詞等編輯用文字框的高度級距。不影響對話輸入框',
    textAreaTextSize: '上述編輯用文字框中的文字大小級距。不影響對話輸入框',
    sideBarSize: '側邊欄寬度級距',
    assetWidth: '對話內資源圖片的最大寬度',
    animationDurationMultiplier:
        '介面轉場與動畫的時長倍率。0 表示立即完成，1 使用預設時長，2 為兩倍時長。不影響載入指示器與角色粒子效果。',
    hideRecentChats: '未選取角色時，隱藏側邊欄中的最近對話清單',
    hidePublicStats:
        '將 PocketRisu 識別碼傳送至 PocketRisu 統計伺服器，並附在 OpenRouter 請求中，同時在首頁顯示 PocketRisu 使用者統計資料。',
    showRequestStatus:
        '發出模型預設集與圖片生成請求時，顯示浮動通知，列出即時階段（連線、思考、回應或停滯）、思考與回應的 Token 數及每秒 Token 數。資料僅保留在記憶體中。關閉後完全停止顯示。',
    customBackground: 'Waifulike 和 Mobile Chat 主題使用的自訂對話背景。',
    textScreenColor: '設定 Waifulike 和 Mobile Chat 主題的訊息文字區背景色。',
    textBorder: '將文字外框繪製在字形填色後方，讓外框留在字形外側，方便在背景圖片上閱讀。',
    showSavingIcon: '資料儲存期間顯示小型儲存中指示圖示。頻繁儲存的頁面特別實用',
    notification: '啟用新訊息的瀏覽器通知。首次啟用時瀏覽器可能會要求權限；若拒絕權限，此選項會自動關閉',
    UiLanguage: '以所選語言顯示介面。',
    translatorLanguage: '角色回應要翻譯成的目標語言，不是原文語言。選擇 `停用` 可關閉翻譯',
    translatorType:
        '選擇翻譯引擎。\n\n- **Google**：免費且快速，支援語言的翻譯品質尚可。\n- **輔助模型**：透過輔助模型進行 LLM 翻譯，最自然但較慢，且會消耗 Token。\n- **Firefox**：使用瀏覽器內建的 Bergamot 翻譯，會下載本機模型。',
    sourceLanguage:
        '設定 Google 翻譯要自動偵測原文語言，或固定假設某個原文語言。通常建議使用自動偵測；短訊息容易誤判時可改成固定語言',
    htmlTranslation: '使用 Firefox／Bergamot 翻譯器時，同時翻譯 HTML 標記。若標記因此損壞，而您只想翻譯純文字，可關閉',
    autoTranslation:
        '收到角色回應後立即自動翻譯。關閉時可使用每則訊息的翻譯按鈕。若希望先看到原文，再等待翻譯，可搭配「不等待翻譯完成」',
    translatorPreset: '選擇要編輯及使用的 LLM 翻譯預設集。每個預設集都會各自儲存翻譯提示詞。',
    moduleName: '模組在 UI 中顯示的名稱；模組與角色之間互相引用時，則使用下方的 Namespace',
    moduleDescription: '模組說明，只會顯示在 UI，不會送給模型',
    hideChatIcon:
        '隱藏對話訊息的傳送者頭像與名稱。若在模組中設定，會套用至使用該模組的對話。適合以 Regex 或背景嵌入自訂對話版面時使用。',
    novelaiToken:
        'NovelAI（`https://novelai.net`）API 使用的 Bearer 權杖。文字生成、圖片生成與語音合成可共用同一權杖。',
    maxContextSize:
        '送給模型的最大輸入 Token 數。超過模型本身的上限（例如 GPT-4o 的 128K）會發生錯誤，因此請維持在實際限制內。數值越大，輸入成本越高',
    streamingOverrideHelp: '啟用後，生成回應時會逐步顯示內容，無需等到整段回應完成。',
    decoupledStreamingHelp:
        '以串流方式傳送請求，完成後一次顯示完整回應。可避開部分供應商的非串流輸出限制與逾時問題，並減少逐一繪製 Token 的負擔。',
    modelPresetProfileReplaceHelp: '以另一個模型取代此預設集的模型。不相容的設定會保留但不會啟用。',
    modelPresetDeleteHelp: '刪除此模型預設集設定。',
    modelCapabilityStreamingHelp: '支援在生成時逐步接收並顯示回應。',
    modelCapabilityVisionHelp: '支援理解隨對話傳送的圖片。',
    modelCapabilityImageOutputHelp: '支援在回應中生成圖片。',
    modelCapabilityToolsHelp: '支援呼叫外部工具或函式執行工作，並使用其結果。',
    modelCapabilityJsonHelp: '支援以結構化 JSON 格式生成回應。',
    modelCapabilityReasoningHelp: '支援在產生最終答案前進行推理。',
    modelPresetRequestFormatHelp:
        '選擇端點實作的請求與回應通訊協定。Mistral、Ollama、vLLM 等相容伺服器通常使用 OpenAI Chat Completions。',
    modelPresetServiceTierHelp:
        '選擇回應速度計費等級。Flex 較便宜但較慢，Priority 較快但較貴。Vertex AI 僅在全球位置支援此設定。',
    modelPresetPromptCacheModeHelp:
        '僅限 GPT-5.6 及更新版本。隱式模式使用自動中斷點，顯式模式僅使用提示詞快取卡和明確設定的中斷點。',
    modelPresetLocationHelp:
        'Vertex AI 使用的 Google Cloud 位置。除非所選模型或專案要求特定區域，否則請保留 `global`。',
    cloudflareAccountIdHelp: 'Workers AI API 端點使用的 Cloudflare 帳戶識別碼，可在 Cloudflare 控制台找到。',
    customFlagHasAudioInputHelp: '允許模型輸入包含音訊附件。',
    customFlagHasAudioOutputHelp: '將模型視為可回傳生成的音訊。',
    customFlagHasVideoInputHelp: '允許模型輸入包含影片附件。',
    customFlagDeepSeekThinkingInputHelp:
        '啟用後，會將最後一則助理預填訊息中儲存的推理內容以 `reasoning_content` 傳送，必要時改用 `<think>` 標籤。',
    customFlagDeepSeekThinkingOutputHelp:
        '啟用後，將 DeepSeek 的推理過程與最終答案分開顯示。若缺少 `reasoning_content`，則改用 `<think>` 標籤。',
    modelPresetImageInputHelp: '傳送圖片給模型。預設關閉。僅在模型接受圖片時啟用（例如 Ollama 的 gemma3、llava）。',
    modelPresetFoldSystemHelp:
        '傳送前將系統訊息轉為使用者訊息。預設關閉。適用於原生不支援系統角色的模型（例如 Ollama 的 gemma3）。',
    modelPresetKeepFirstSystemHelp: '合併時保留開頭的系統訊息，不予轉換。適用於允許開頭有一則系統訊息的模型。',
    modelPresetAlternateRoleHelp:
        '合併連續的同角色訊息。預設關閉。適用於要求使用者與助理輪流發言的模型（例如 gemma）。',
    modelPresetStartWithUserHelp:
        '對話並非由使用者開始時，在開頭插入空白使用者訊息。預設關閉。適用於要求首則訊息來自使用者的模型。',
    modelPresetGlobalBindingHelp: '用作新對話的主模型綁定。',
    modelPresetGlobalSubBindingHelp: '用作新對話的輔助模型綁定。',
    modelPresetGlobalAuxBindingHelp: '在新對話中為輔助工作使用獨立預設集。',
    modelPresetOverwriteDesc: '將目前的預設值套用至所有現有對話。',
    modelPresetCacheEnableHelp:
        '將重複的提示詞前綴快取在 Google 伺服器上，降低輸入 Token 費用。快取範圍由提示詞模板中的快取卡或自動快取點決定。',
    modelPresetCacheTtlHelp: '伺服器保留快取的時間。整段保留期間都會產生儲存費用。',
    modelPresetCacheExtendHelp: '每次請求命中快取時延長保留時間。',
    modelPresetCacheMinTokensHelp: '提示詞小於此大小時不建立快取。',
    modelPresetCacheGrowthHelp: '提示詞尾端未快取的部分超過此 Token 數時，重新建立快取。',
    modelPresetTestHelp: '向此預設集傳送一則訊息，測試憑證與端點能否正常運作。訊息不會儲存至任何對話。',
    apiKeyManagerDesc: '儲存 API 金鑰，方便多個預設共用。',
    modelPresetManagerDesc: '儲存供請求使用的 LLM 模型資訊。',
    modelPresetPromptPresetFirst: '使用提示詞預設集的上下文與回應長度上限。',
    modelPresetPromptParamsFirst:
        '所有對話的主模型請求都會優先套用提示詞預設集的取樣參數，再使用模型預設集。輔助模型參數不會被覆寫。',
    modelPresetDefaultMaxContext: '模型預設集未填寫上下文上限時使用的預設上下文長度。',
    modelPresetDefaultMaxResponse: '模型預設集未填寫輸出上限時使用的預設回應長度上限（Max Tokens）。',
    profileVisibilityLevel: '在目錄清單中隱藏過時或已棄用的模型設定檔。',
    maxResponseSize:
        '單次回應的最大輸出 Token。過低會截斷回應；過高會增加成本，也可能讓回應變得過於冗長。大多數情況 256–1024 即可',
    seed: '用於生成可重現輸出的 Seed。相同輸入加上相同 Seed，回應通常會近似一致；可用於比較提示詞時降低隨機差異。僅 OpenAI／反向代理／OpenRouter 模型支援',
    imageReferencePreset: '供 NovelAI 生成圖片時使用的參考圖片組。',
    imageReferencePresetToggle:
        '按左鍵只在此對話啟用預設集，按右鍵則在所有對話啟用。氛圍轉移與參考功能無法併用，合計最多可使用 16 個參考。點選右上角的設定按鈕管理預設集。',
    imageCharacterPresets: '角色預設集是可自行編寫的標籤組。請用 `###` 標題與換行分隔各個預設集。',
    imageGenerationSeed: '留空時會傳送隨機值。',
    imageGenerationPresetQuickEdit: '右鍵點選生成設定或畫風預設集欄位，即可直接編輯所選預設集。',
    topK: '只保留機率最高的前 K 個候選 Token。數值較低會更保守、較重複；較高會增加多樣性。約 40 是常見中間值。並非所有模型都支援',
    minP: '移除機率低於最高機率 Token 某一比例的候選 Token。常見約 0.05–0.1。相較 Top P 更能依分布動態調整，因此近年較常使用',
    topA: '依最高機率 Token 的平方（或其比例）動態裁切候選 Token。`0` 代表停用。NovelAI 與部分本機模型會使用此參數',
    repetitionPenalty:
        '降低已出現 Token 再次出現的機率。`1.0` 為不懲罰；`1.1` 是常見的輕度懲罰。設太高會讓模型連自然的重複都刻意避開，使文句變得生硬',
    reasoningEffort:
        '設定支援 `reasoning_effort` 參數的模型要投入多少推理。數值越高，通常推理會更深入，但速度較慢、成本也較高。\n\n- **-1**：最低（Minimal）\n- **0**：低（Low）\n- **1**：中（Medium）\n- **2**：高（High）',
    verbosity: '部分 OpenAI 模型的回應長度控制。`0` 偏精簡，`2` 偏長篇；只有支援此參數的模型才有效',
    personaName: '目前使用者人設的名稱。對話中的 `{{user}}` 變數會填入此名稱，也是角色用來稱呼您的名稱',
    personaNote: '此人設的備註或識別名稱（僅在「進階 → personaNote」啟用時顯示），可用來區分顯示名稱相同的人設。',
    personaDescription:
        '使用者人設資訊。會嵌入送給模型的系統提示詞，讓模型了解使用者是誰。例如：「<user> 是一名 20 歲女性，平常說話冷靜。」',
    personaLargePortrait: 'Waifulike 等主題會以大型立繪取代使用者人設圖示。想顯示人設全身立繪時可使用',
    personaExport: '將目前的人設匯出為 PNG 檔。',
    personaDelete: '刪除目前的人設。人設會立即刪除，不會像角色一樣移至垃圾桶。',
    hypaV3Description: 'HypaMemory V3 是結合摘要與向量搜尋的長期記憶系統。',
    hypaV3Preset: 'HypaV3 設定預設集。可成組儲存與載入常用的摘要和檢索設定。',
    hypaV3EmbeddingModel: '要使用所選供應商的哪個嵌入模型。',
    embeddingApiKey: '呼叫嵌入模型使用的 API 金鑰。',
    embeddingCustomURL: '自訂 Embedding 模型的 OpenAI 相容端點 URL。自架或使用開源 Embedding 伺服器時可設定',
    ttsEnable: '啟用文字轉語音按鈕及相關設定，以語音朗讀訊息。',
    ttsAutoSpeech: '收到角色回應後自動播放語音。行動瀏覽器可能會在背景阻擋播放；啟用後請先點選一次畫面以授予播放權限',
    ttsReadOnlyQuoted: '僅朗讀雙引號（"）或直角引號（「 」）內的文字，略過回應中的其他內容。',
    ttsElevenLabsKey: 'ElevenLabs（https://elevenlabs.io）API 金鑰。可提供自然度很高的語音，具有少量免費額度與付費方案',
    ttsVoicevoxUrl:
        '本機執行中的 VOICEVOX（https://voicevox.hiroshiba.jp/）引擎 URL（例如 `http://localhost:50021`），特別適合日文語音合成',
    ttsFishSpeechKey: 'Fish Audio（`https://fish.audio/`）API 金鑰。提供多種自然的說話者音色。',
    naiModel: '要使用的 NovelAI 圖片模型。較新的模型通常畫質更好，但會消耗稍多 Anlas（由您的訂閱方案扣除）',
    naiResolution: '使用針對 NAI 最佳化的預設解析度，或輸入自訂圖片解析度。超過「一般」尺寸會消耗 Anlas。',
    naiWidth: '圖片寬度。NAI 建議使用 832×1216 等預先定義的解析度',
    naiHeight: '圖片高度。NAI 建議使用 832×1216 等預先定義的解析度',
    naiSampler: '所選模型支援的 Sampler。各模型建議的 Sampler 請參考 NovelAI 官方說明',
    naiNoiseSchedule: 'Noise Schedule。大多數設定使用 `native`（模型建議）或 `karras`；其他選項需確認模型是否相容',
    naiSteps: '取樣步數。NAI 建議約 28；大幅提高通常只會增加 Anlas 成本',
    naiCFG: '提示詞遵循強度（CFG）。NAI 常見為 5–7，但建議值會依模型而不同',
    naiCFGRescale: 'CFG Rescale 修正。0 代表停用；常見為 0.5–0.7，可改善部分模型的顏色與對比',
    naiReferenceType: '選擇要參考的細節。V4.5 與 V5 可參考角色外觀、畫風或兩者。V5 也支援單獨參考服裝。',
    naiReferenceStrength: '數值越高，結果越接近參考圖片。V4.5 的滑桿範圍為 0～1，V5 為 −5～+5。',
    naiReferenceFidelity: '參考條件的約束程度。數值越高，越難以提示詞覆寫。（0～1）',
    naiImageReference: '生成時參考另一張圖片中的角色或畫風。',
    naiInfoExtracted: '此氛圍檔案包含多個資訊擷取量數值，請選擇要使用的值。',
    naiRefStrength: '參考強度。低值只會輕微借用，高值會更接近原圖；一般建議介於 0.5–0.8',
    naiVarietyPlus: 'Variety+ 模式。相同提示詞下會生成更多樣化的結果',
    naiLegacyUC: '使用舊版 unconditional（負面提示詞）處理方式。只對 NAI Diffusion 4 full／curated 模型有效',
    comfyUrl:
        '此瀏覽器存取的本機 ComfyUI 伺服器網址（例如 `http://localhost:8188`）。生成時，瀏覽器透過此網址與本機工作流程連線至 ComfyUI。Node 僅協調工作狀態與結果，無需對外開放防火牆連接埠。',
    comfyTimeout: '若 ComfyUI 未在此時間內回應，請求會視為失敗。',
    bootBackupReminder:
        '啟用後，PocketRisu Kei 每次啟動都會詢問是否立即建立伺服器備份，方便在使用前保留資料。確認後會執行完整伺服器備份，載入畫面會等候備份完成。略過則直接進入應用程式。',
    autoBackupSchedule: '啟用後，距離上次備份達指定天數時會自動建立備份。',
    systemLogsExplicitOnlyHint: '不含主控台、未捕捉的例外與框架擷取的內容',
    migrationUpstreamExportDesc: '匯出與原版 RisuAI 相容的備份。',
    migrationUpstreamRestoreDesc: '從原版 RisuAI 匯出的本機備份還原。',
    migrationPartialBackupDesc: '儲存較小的本機備份，僅含資料庫與必要圖片。',
    migrationDatasetExportDesc: '將存檔資料匯出為資料集檔案。',
    backupLocalDownloadDesc: '以目前的資料建立新備份，直接下載到裝置。',
    backupLocalRestoreDesc: '從裝置上的備份檔案還原。',
    storageOptimizeWhat: '只移除舊存檔資料與空白空間。目前的對話、角色及設定會保持不變。',
    storageWalCleanupWhat: '清理 WAL 會移除資料庫暫存檔。',
    storageHypaCleanupWhat:
        '將快取的嵌入向量與所有對話中現存的 HypaMemory 摘要比對，刪除原文已不存在的向量。不會刪除摘要文字或對話資料。',
    storageInternalOnlyHint: '關閉時只顯示 PocketRisu Kei 項目。開啟後會以整個磁碟為基準，包含系統與可用空間。',
    storageCharactersDesc: '各角色的角色卡、媒體與對話所占的估計位元組數。',
    storageModulesDesc: '各模組的本文與資源所占的位元組數。',
    storageRowMainDataDesc: '對話、角色、模組等重要資料所占的空間。',
    storageRowPluginDataDesc: '外掛自行儲存的資料。',
    storageRowLogsDesc: '系統記錄與請求記錄所占的空間。',
    storageRowKvAssetsDesc: '角色卡、表情圖片、額外資源、人設圖示等媒體。',
    storageRowKvInlayDesc: '嵌入對話訊息的圖片（含原圖、縮圖與中繼資料）。',
    storageDiskOtherDesc: '作業系統與 Kei 以外的程式所占的空間。',
    storageRowDriveDesc: '上傳至雲端硬碟的檔案所占的空間。',
    storageRowKvUncategorizedDesc: '上述類別以外的資料，例如快照、向量快取及資料庫 WAL 暫存檔。',
    storageRowReclaimablePagesDesc: '使用應用程式時留下的閒置存檔資料。清理不會刪除目前的對話或設定。',
    storageRowFileBackupsDesc: '手動匯出並儲存在磁碟 backups/ 資料夾中的備份。',
    storageOrphanWhat: '已不再被任何角色、模組、人設、圖片設定或外掛引用的媒體。',
    storageOrphanWhen: '刪除後無法復原，請在清理前先備份。',
    storageOrphanAutoCleanDesc: '每次連線至伺服器時，自動清理未引用的資源。',
    storageBackupsAutoDesc:
        '供快速復原的檔案，不含角色資源或內嵌圖片。系統會自動管理，也可透過上方的「建立備份」手動建立。',
    backupServerDesc: '包含角色資源與內嵌圖片的完整備份。',
    backupLocalDesc: '將備份下載至裝置，或從裝置上的檔案還原。',
    migrationDesc: '在 RisuAI（或相容系統）與 PocketRisu Kei 之間移轉資料。可從原版匯入，或匯出為與原版相容的格式。',
    backupSettingsOnlyDesc: '匯出設定備份，不含對話、角色等資料。',
    appInstallDesc: '將 PocketRisu Kei 安裝為應用程式。',
    exportTranslationCacheDesc: '將目前的翻譯快取儲存為 JSON 檔案。',
    importTranslationCacheDesc: '合併先前匯出的 JSON 快取檔案中的譯文。',
    cleanupUnusedTranslationCacheDesc: '僅刪除原文已不再用於對話或摘要的快取項目。',
    requestLogsStorageDesc: '儲存空間已滿時，會先刪除最舊的請求記錄。',
    ttsGptSoVitsServerUrlDescription: 'GPT-SoVITS api_v2.py 伺服器（例如 http://127.0.0.1:9880）',
    ttsGptSoVitsReferenceAudioPathDescription: 'GPT-SoVITS 伺服器可存取的路徑（建議使用 3～10 秒的參考音訊）',
    pluginStorageBackendSaveDesc: '透過 pluginStorage 儲存 · 包含在原版 RisuAI 相容備份中',
    pluginStorageBackendLocalDesc: '透過 safeLocalStorage 儲存 · 不包含在原版 RisuAI 相容備份中',
    pluginStorageBackendIdbDesc: '透過 getLocalPluginStorage 儲存 · 不包含在原版 RisuAI 相容備份中',
    modelPresetCredentialHelp: '從 API 金鑰清單選擇憑證，或直接輸入。',
    onboardingHTMLHint:
        '在元素上使用 risu-change-var-name 與 risu-change-var-value 設定對話變數。點選的元素會加上 .selected 類別。',
    privacyGuardMode:
        '隱私模式會隱藏標記為隱藏的資料夾、其中的內嵌圖片及伺服器雲端硬碟的私人資料夾，並在每次造訪時要求輸入密碼。',
}
