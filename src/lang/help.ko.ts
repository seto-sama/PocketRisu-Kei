export const helpKo = {
    shakeGestureConfirm: '흔들기 액션을 실행할 때 확인 창을 표시합니다.',
    trashAutoDeleteSchedule:
        '휴지통에 넣은 뒤 지정한 기간이 지나야 파일이 삭제됩니다. 0을 입력하면 자동 삭제를 하지 않습니다.',
    usageEntryTokens:
        '입력 토큰은 전체 입력(캐시 읽기|캐시 생성), 출력 토큰은 전체 출력(추론) 형식입니다. 캐시 생성이 없으면 캐시 읽기만 표시됩니다.',
    translationCacheSearchLimit: '오류를 방지하기 위해 번역 캐시는 최신순으로 100개씩 로딩됩니다.',
    translationDialogClearAfterConfirm: '번역 완료된 내용이 입력창에 붙여넣기된 후 번역 입력칸을 비웁니다.',
    translationDialog: '입력한 내용을 번역합니다. 번역 후에 확인 버튼을 누르면 해당 내용이 입력창에 붙여넣기됩니다.',
    banCharacterset: '선택된 문자 집합의 문자가 응답에 포함되어 있으면 응답을 자동으로 재생성합니다.',
    tempature: '낮을수록 일관되고 예측 가능한 답변이, 높을수록 창의적이고 무작위적인 답변이 생성됩니다.',
    frequencyPenalty:
        '값이 높을수록 응답 내에서 대사가 반복되는 걸 줄여주지만, 값이 높으면 캐릭터의 반응이 이상해질 수 있습니다.',
    presensePenalty:
        '값이 높을수록 전체 콘텍스트 내에서 대사가 반복되는 걸 줄여주지만, 값이 높으면 캐릭터의 반응이 이상해질 수 있습니다.',
    sdProvider: '채팅 중 이미지를 생성할 때 사용할 백엔드를 선택합니다.',
    animaArtistTagCompatibility:
        'Anima/ComfyUI 형식의 작가 태그 `(@작가 이름:가중치)`를 NovelAI의 `가중치::artist:작가 이름::` 형식으로 변환하고, ComfyUI에서는 역방향으로 변환합니다.',
    descBrowserNotification: '응답이 완료되면 브라우저 알림을 표시합니다.',
    descMessageSound: '응답이 완료되면 효과음을 재생합니다.',
    descTranslateSound: '번역이 완료되면 효과음을 재생합니다.',
    charDesc: '캐릭터의 프로필 및 설정 등을 입력하는 곳입니다.',
    charFirstMessage: '채팅을 시작하기 위한 초기 세팅, 이야기의 프롤로그 등을 입력하는 곳입니다.',
    lorebook:
        '캐릭터에 대한 추가 정보 등을 입력할 수 있는 사전입니다. 컨텍스트에 활성화 키가 있는 로어북만 프롬프트에 추가됩니다.',
    loreName: '로어의 이름입니다. AI에 영향을 주지 않습니다.',
    loreActivationMode:
        '사슬 아이콘은 활성화 키를 사용하는 일반 모드입니다. 좌클릭하면 태양 아이콘으로 바뀌며 이 로어가 항상 활성화됩니다. 우클릭하면 달 아이콘으로 바뀌며 활성화 키와 보조 키가 각각 하나 이상 컨텍스트에 있어야 활성화됩니다.',
    loreActivationKey:
        '활성화 키가 컨텍스트에 존재하면 해당 로어의 내용이 프롬프트에 추가됩니다. 쉼표를 이용해 여러 활성화 키를 입력할 수 있습니다.',
    loreorder:
        '숫자가 작은 로어부터 차례대로 프롬프트 블럭 안에 추가됩니다. 최대 토큰 수를 초과한 경우 배치 순서가 작은 것부터 잘립니다.',
    regexScript:
        '정규식 스크립트는 대상에 매칭되는 텍스트를 출력 형식으로 변경하는 스크립트입니다.\n출력 형식에는 대상에서 캡쳐한 $ 패턴 및 CBS, @@를 이용한 데코레이터를 사용할 수 있습니다.',
    regexOrder: '숫자가 큰 정규식부터 작동합니다. 음수 입력 가능.',
    exampleMessage:
        '캐릭터의 출력에 영향을 주는 예시 대화입니다.\n\n대화의 예시 형식:\n\n```\n<START>\n{{user}}: 안녕\n{{char}}: 안녕하세요\n<START>\n{{user}}: 안녕\n하루이: 안녕하세요\n```\n\n```<START>```는 새로운 대화의 시작을 나타냅니다.',
    creatorQuotes:
        '첫 번째 메시지 위에 나타나며, 프롬프트에 포함되지 않습니다. 주로 유저에게 캐릭터를 소개하는 용도로 사용됩니다.\n다른 언어로 코멘트를 추가하려면 + 버튼을 누르세요.',
    systemPrompt: '메인 프롬프트가 비어있지 않은 경우 설정에서 메인 프롬프트를 대체하는 프롬프트입니다.',
    legacySettings: '해당 프롬프트는 더 이상 사용되지 않으며, 요청에 포함되지 않습니다.',
    promptTemplateTokens:
        '프롬프트의 토큰 수를 CBS 파싱 후(CBS 파싱 전) 기준으로 표시합니다.\n캐릭터 설명, 로어북, 작가의 노트, 글로벌 노트 덮어쓰기, 채팅 내용 등 요청할 때 채워지는 내용은 포함되지 않습니다.',
    chatNote: 'UJB, 메모리, 유저 노트 등으로 불리며, 주로 프롬프트 하단에 삽입되어 모델에게 강한 영향을 끼칩니다.',
    personality:
        '캐릭터의 성격에 대한 간단한 설명입니다. **이 옵션을 사용하는 것은 권장되지 않습니다. 대신 캐릭터 설명에 설명하십시오.**',
    scenario:
        '캐릭터의 시나리오에 대한 간단한 설명입니다. **이 옵션을 사용하는 것은 권장되지 않습니다. 대신 캐릭터 설명에 설명하십시오.**',
    utilityBot:
        '프롬프트 프리셋 및 페르소나를 제외하고, 캐릭터 설명 및 로어북(모듈 로어북 포함), 현재 채팅 내용만 요청에 포함하는 특수 모드입니다.',
    loreSelective: '활성화 키와 두번째 키 둘 다 컨텍스트에 존재해야 로어가 활성화됩니다.',
    replaceGlobalNote: '프롬프트 프리셋의 글로벌 노트 블록을 해당 내용으로 대체합니다.',
    insertAssetPrompt:
        '프리셋의 글로벌 노트 마지막에 에셋 출력 지시문과 이미지 목록을 추가합니다. 글로벌 노트 블록이 없으면 삽입되지 않습니다.',
    assetPrompt: '이 프롬프트는 에셋 프롬프트 삽입이 켜져 있을 때만 삽입됩니다.',
    assetStyle:
        '에셋 프롬프트로 삽입된 에셋의 표시 형식을 결정합니다. 정적은 이미지의 전체 비율을 유지하고, 동적은 평소에는 이미지가 접혀 있다가 커서를 호버링하면 펼쳐집니다.',
    additionalAssets:
        '캐릭터나 모듈에 함께 담기는 이미지·영상·오디오 파일입니다. 채팅 메시지나 정규식, 백그라운드 임베딩 등에서 CBS를 이용해 화면에 표시할 수 있습니다.',
    backgroundHTML: 'HTML 및 CSS 데이터를 삽입합니다.\nCBS를 이용해 조건문이나 추가 에셋 등을 사용할 수 있습니다.',
    additionalText: 'AI가 필요한 경우에만 캐릭터 설명에 추가 될 텍스트입니다. 두 개의 새 줄로 구분합니다.',
    topP: 'Top P는 뉴클레우스 샘플링을 위한 확률 임계값입니다. 모델은 top_p 확률 질량을 가진 토큰의 결과를 고려합니다.',
    sayNothing: '아무 내용도 입력하지 않고 전송 버튼을 눌렀을 때 자동으로 `*says nothing*` 를 입력합니다.',
    ccv3Format: '일반적으로 CHARX-JPEG 또는 CHARX를 사용합니다.',
    imageCompression:
        '캐릭터 내보내기 시 이미지를 압축합니다. 애니메이션 이미지가 작동하지 않는 경우 이 옵션을 비활성화해보세요.',
    disableGlobalLorebookRecursiveScanning:
        "로어북의 재귀 검색 기능을 끕니다. 캐릭터 개별 설정에서 '재귀 검색'을 사용하기로 한 경우 해당 설정이 우선됩니다.",
    inlayImageCompression: '새 인레이 이미지를 압축 후에 저장합니다. 끄면 원본 크기의 무손실 PNG로 저장합니다.',
    inlayImageSize:
        '설정 해상도를 초과한 이미지를 축소 후 저장합니다. NAI Normal 크기를 사용하는 경우 1K로 충분합니다.',
    inlayImageFormat: '인레이 이미지를 WebP 또는 무손실 PNG로 저장합니다.',
    inlayImageLossy: '켜면 WebP를 손실 방식으로 압축합니다. 끄면 무손실 WebP로 저장합니다.',
    inlayImageQuality: '손실 WebP의 화질을 설정합니다. 높을수록 파일 크기가 커집니다.',
    inlayCompressAllDesc: '모든 인레이 이미지를 현재 압축 설정에 따라 다시 저장합니다.',
    showModelInSidebar:
        '채팅별로 메인 모델 및 보조 모델을 고정하는 바인딩 기능을 활성화합니다. 비활성화될 경우 모델 프리셋 탭의 전역 모델 설정이 사용됩니다.',
    showPresetInSidebar: '채팅별로 프롬프트 프리셋을 고정하는 바인딩 기능을 활성화합니다.',
    showPersonaInSidebar: '채팅별로 페르소나를 고정하는 바인딩 기능을 활성화합니다.',
    showModuleSidebar: '사이드바에 모듈 선택 버튼을 표시합니다.',
    disableToggleBinding: '채팅별로 토글 값을 고정하는 바인딩 기능을 활성화합니다.',
    keiClipboard:
        'Ctrl+C / Ctrl+X로 복사한 내용을 OS 클립보드 대신 서버에 저장되는 전용 클립보드에 넣습니다.\n모바일에서는 두 손가락 터치로 케이보드를 열 수 있습니다. 종원 방지 모드를 켜면 자동으로 켜집니다.',
    keepSessionAlive: '인간에게 들리지 않는 소리를 재생해 백그라운드에서도 탭이 활성 상태로 유지되도록 합니다.',
    disableMobileBackNavigation:
        '모바일 브라우저에서 뒤로 가기 버튼이나 제스처를 입력했을 때 확인 창을 표시해 실수로 페이지를 벗어나지 않도록 합니다.',
    gptVisionQuality:
        '인풋으로 포함되는 이미지의 해상도를 설정합니다. 품질이 높을수록 세부 정보를 더 잘 인식하지만 입력 토큰과 지연 시간이 늘어날 수 있습니다.',
    genTimes:
        '신규 응답 생성 시 만들 스와이프의 총 개수입니다. 도구 호출 시나 리롤 시에는 작동하지 않으며, 캐싱 없이 사용하는 경우 비용이 증가할 수 있습니다.',
    requestretrys:
        '요청 실패 시 재요청할 횟수를 설정합니다. 재요청은 1~3회에 약 1초, 4~5회에 약 5초, 이후에는 약 10초를 기다린 후에 진행됩니다.',
    outputRepetitionDetection:
        '같은 내용의 출력이 지정된 횟수 이상 반복되면 해당 요청을 자동으로 취소합니다. 값을 비워두면 비활성화됩니다.',
    chatLoadInitialPages:
        '채팅 화면을 열 때 처음 렌더링할 최근 채팅 메시지 개수입니다. 값이 높을수록 더 많은 기록을 바로 볼 수 있지만 긴 채팅을 열 때 무거워질 수 있습니다.',
    chatLoadAdditionalPages:
        '위로 스크롤할 때마다 추가로 렌더링할 이전 채팅 메시지 개수입니다. 값이 높을수록 반복 로딩은 줄지만 한 번의 로딩이 무거워질 수 있습니다.',
    additionalParamsHelp:
        '한 줄에 하나씩. `key=value` / `key=json::{...}` / `header::Name=value` / `key={{none}}` 지원.',
    tokenizerOverrideHelp: '토큰 계산용. 자동으로 두면 프로필 권장값을 사용합니다.',
    triggerScript:
        '조건이 충족될 때 실행되는 커스텀 스크립트입니다. 채팅 데이터를 수정하거나, 명령어를 실행하거나, 변수를 변경하는 등의 작업에 사용할 수 있습니다.\n{{button::Display::TriggerName}} 나 `risu-trigger="<TriggerName>"` 등을 이용해 버튼 형태로 실행할 수도 있습니다.',
    combineTranslation:
        'HTML 태그로 분리된 문장을 합쳐서 번역한 후, 번역된 결과에 다시 디스플레이 수정 정규식을 적용합니다.',
    nickname: '`{{char}}` 또는 `<char>`를 해당 내용으로 대체합니다. 주로 시뮬봇에서 사용합니다.',
    useRegexLorebook:
        '활성화되면 로어북 검색에 문자열 일치 대신 정규식을 사용합니다.\n/regex/flags 형식을 입력할 수 있습니다.',
    onboarding:
        '채팅을 시작하기 전에 사용자가 선택지를 고를 수 있게 해주는 간단한 설문입니다. 각 답변은 채팅 변수에 저장되며 `{{getvar::이름}}`이나 트리거에서 사용할 수 있습니다.\n\n사용자가 완료하거나 건너뛰기 전까지 채팅에 온보딩을 여는 배너가 표시됩니다. 채팅 메뉴에서 다시 열 수도 있습니다.\n\n**폼** 모드에서는 선택지와 텍스트 질문을 만들 수 있습니다. 다중 선택 답변은 JSON 배열로 저장됩니다.\n\n**HTML** 모드에서는 직접 레이아웃을 작성할 수 있습니다. CBS와 추가 에셋을 사용할 수 있고, 채팅 메시지와 동일하게 정화되며 `<style>`을 지원합니다. 요소에 `risu-change-var-name="변수명"`과 `risu-change-var-value="값"`을 추가하면 클릭 시 변수가 설정되고, 클릭된 요소에는 `selected` 클래스가 붙습니다. `<input>`, `<select>`, `<textarea>`에서는 입력값이 변수에 저장됩니다. 선택한 값은 완료를 눌러야 저장되므로, 온보딩 안의 `{{getvar::이름}}` 같은 CBS에는 온보딩을 열기 전의 값이 표시됩니다.',
    customPromptTemplateToggle:
        '`토글 변수=토글 입력 방식(생략 가능)=토글 이름` 형식으로 전용 토글을 정의할 수 있습니다. 각 토글은 개행으로 구분합니다.',
    defaultVariables:
        '`변수 이름=변수 값` 형식으로 변수를 정의해, 트리거 스크립트 및 CBS로 변수를 읽을 때 해당 값을 초기값으로 설정할 수 있습니다. 각 변수는 개행으로 구분합니다.\n프롬프트 템플릿과 캐릭터에 같은 이름을 가진 변수가 있는 경우 캐릭터 쪽의 변수가 사용됩니다.',
    lowLevelAccess: '트리거 및 Lua 스크립트에서 AI 모델을 실행하고, 외부 URL과 통신할 수 있도록 허가합니다.',
    v2GetAlertSelect: '선택지는 | 로 구분합니다.',
    v2RegexTest: '정규표현식에 매칭이 되면 1, 매칭이 되지 않으면 0을 출력합니다.',
    v2Calculate:
        '기본 산술 연산(+, -, *, /, %, ^), 비교 연산자(<, >, <=, >=, =, !=), 논리 연산자(&&, ||, !), 괄호를 사용한 우선순위 설정, $변수명 형태의 변수 치환을 지원하는 수학 표현식을 계산합니다. 변수는 자동으로 숫자로 변환되며 유효하지 않은 경우 0으로 처리됩니다.',
    namespace: '시스템이 각 모듈을 구분할 때 사용하는 고유 식별자입니다.',
    moduleIntergration:
        '모듈 네임스페이스를 입력하여 프롬프트와 모듈을 연동할 수 있습니다. 여러 모듈을 활성화하려면 쉼표로 구분하세요. 예: `module1,module2,module3`.',
    hypaPresetIntegration:
        '하이파메모리 프리셋 이름을 입력하여 프롬프트와 요약 설정을 연결할 수 있습니다. 대소문자 및 공백을 구분하며, 동일한 이름의 하이파메모리 프리셋이 여러 개 있는 경우 가장 상단의 프리셋이 선택됩니다.',
    presetSendPastChatsAsSystem:
        '대화 기록을 시스템 역할로 전송합니다. 원래 역할은 메시지 내용의 `user:` 및 `assistant:` 접두사로 변환됩니다.',
    personaModuleBinding: '선택한 페르소나가 활성화된 채팅에서 해당 모듈이 활성화됩니다.',
    chatModulesInfo:
        '현재 채팅에서만 모듈을 활성화할 수 있습니다. 우클릭 또는 길게 누르면 현재 캐릭터의 모든 채팅에 모듈이 적용됩니다.',
    customCSS: '스타일링을 위한 커스텀 CSS입니다.',
    globalCustomCSS: '테마를 변경해도 유지되는 전역 커스텀 CSS입니다.',
    presetEnableJsonSchema: 'JSON 스키마를 지원하는 모델에 아래 스키마를 전송하여 응답 형식을 제한합니다.',
    jsonSchema:
        '모델에게 전송할 스키마 내용입니다. PocketRisu Kei에서는 TypeScript 인터페이스의 하위 집합을 사용할 수도 있습니다. 자세한 내용은 TypeScript 문서를 참조하세요. (https://www.typescriptlang.org/docs/handbook/interfaces.html)',
    strictJsonSchema:
        '요청에 strict 옵션을 추가해 응답 형식이 스키마에서 벗어나지 않도록 제한합니다. 지원되는 프로바이더 및 문법이 제한되어 있으므로 자세한 내용은 문서를 참조하세요. (https://developers.openai.com/api/docs/guides/structured-outputs)',
    extractJson:
        '비워두지 않으면 응답에서 특정 JSON 데이터를 추출합니다. 예를 들어 `{"response": {"text": ["hello"]}}` 응답에서 `response.text[0]`을 추출하려면 `response.text.0`을 입력하세요.',
    translatorNote:
        '캐릭터의 말투 등 번역 모델 전용 추가 프롬프트를 넣을 수 있습니다. 번역가의 노트는 번역 프롬프트의 `{{slot::tnote}}` 부분에 들어갑니다.',
    chatHTML: '각 채팅으로 삽입될 HTML입니다.',
    systemContentReplacement: '모델이 시스템 역할 입력을 지원하지 않는 경우 해당 프롬프트 포맷으로 대체합니다.',
    systemRoleReplacement: '모델이 시스템 역할 입력을 지원하지 않는 경우 시스템 역할을 대체하는 역할입니다.',
    summarizationPrompt:
        '요약에 사용되는 프롬프트입니다. 비어 있으면 기본 프롬프트를 사용합니다. 채팅 데이터는 {{slot}}을 이용해 프롬프트에 넣을 수 있습니다. ChatML 형식을 지원합니다.',
    translatorPrompt:
        '번역에 사용되는 프롬프트입니다. 번역기 언어는 {{slot}}, 번역할 내용은 {{slot::content}}, 번역가의 노트는 {{slot::tnote}}를 이용해 프롬프트에 넣을 수 있습니다. ChatML 형식을 지원합니다.',
    translateBeforeHTMLFormatting:
        '디스플레이 수정 정규식 및 마크다운 변환 등이 적용되지 않은 원문을 기준으로 텍스트를 번역합니다.',
    autoTranslateCachedOnly: '이미 번역되어 번역 캐시가 존재하는 메시지만 자동으로 번역합니다.',
    autoTranslateLastOutputOnly:
        '마지막 아웃풋 내용 중 가장 비중이 높은 언어가 UI 언어와 다른 경우에만 자동으로 번역합니다.',
    comfyWorkflow:
        "Comfy UI의 API 워크플로우를 입력하세요. Comfy UI에서 'Workflow > Export (API)' 버튼을 눌러 API 워크플로우를 가져올 수 있습니다. 워크플로우의 {{risu_prompt}}가 Risu에서 제공하는 프롬프트로 대체됩니다.",
    automaticCachePoint:
        '명시적으로 설정된 캐시 포인트가 없으면 최근 사용자 메시지 최대 3개에 캐시 포인트를 자동으로 지정합니다.',
    promptInfoInsideChatDesc: '채팅 메타데이터에 프롬프트 프리셋 이름과 활성화된 토글 정보를 저장합니다.',
    settingsCloseButtonSize: '설정 창 닫기(X) 버튼 크기입니다.',
    hideAllImagesDesc: '캐릭터 아이콘, 이미지 에셋, RisuRealm 캐릭터 아이콘을 가립니다.',
    preloadChatImagesDesc:
        '스크롤할 때 화면이 튀지 않도록 주변 인레이와 채팅 이미지를 미리 불러옵니다. 끄면 브라우저의 지연 로딩에 맡깁니다.',
    embedding: '임베딩 모델은 여러 기능에서 유사도를 검색할 때 사용됩니다.',
    reSummarizationPrompt:
        '여러 요약을 하나로 합쳐서 다시 요약할 때 사용되는 프롬프트입니다. 비어 있으면 기본 프롬프트를 사용합니다.',
    hypaV3MemoryTokensRatio: '프롬프트의 컨텍스트 중 장기 기억 블록의 {{slot}}에 할당되는 비율입니다.',
    hypaV3ExtraSummarizationRatio:
        '요약을 진행할 때, 해당 비율만큼 최대 컨텍스트 한계 이하보다 더 많은 여유 공간이 남을 때까지 요약을 추가로 작성합니다.',
    hypaV3MaxChatsPerSummary:
        '해당 수만큼의 메시지를 묶어서 요약본을 작성합니다. 상황에 따라 더 적은 메시지로 요약본이 작성될 수 있습니다.',
    hypaV3QueryChatCount:
        '유사도 검색의 쿼리로 사용되는 최근 채팅 메시지 수입니다. 값이 높을수록 더 많은 분량의 채팅으로 유사도를 판별합니다.',
    hypaV3RecentMemoryRatio:
        '메모리 토큰 중 최근 메모리에 할당할 비율입니다. 가장 최근에 만들어진 요약본부터 할당된 토큰이 다 찰 때까지 자동으로 채워집니다.',
    hypaV3SimilarMemoryRatio:
        '메모리 토큰 중 유사 메모리에 할당할 비율입니다. 최근 채팅과의 유사도 점수가 높은 요약본부터 할당된 토큰이 다 찰 때까지 자동으로 채워집니다.',
    hypaV3RandomMemoryRatio: '이미 선택된 요약본을 제외한 나머지 중에서 무작위로 채워집니다.',
    hypaV3PreserveOrphanedMemory:
        '삭제된 채팅 메시지를 참조하는 요약본이 보존됩니다. 비활성화하면 원본 메시지가 없어진 요약본이 자동으로 제거됩니다.',
    hypaV3ProcessRegexScript: 'HypaV3 모달에서 요약을 재생성할 때 입력되는 원본 채팅에 정규식 스크립트가 적용됩니다.',
    hypaV3DoNotSummarizeUserMessage: '유저 메시지를 제외한 나머지 메시지만 요약에 사용합니다.',
    hypaV3EnableSimilarityCorrection:
        '최근 채팅 원문의 전체 요약본을 추가로 유사도 분석에 사용합니다. 실험적 구현과 동시에 활성화할 수 없습니다.',
    hypaV3SummaryChunkSeparator: '요약본을 청크 단위로 분리할 때 사용되는 구분자입니다.',
    hypaV3UseExperimentalImpl: '메시지를 문단 단위로 분할하여 유사도 검색을 실행합니다.',
    hypaV3AlwaysToggleOn: '활성화 시 캐릭터를 선택할 때 하이파메모리 토글이 자동으로 활성화됩니다.',
    toggleHypaMemory:
        '이 채팅에서 하이파메모리(장기 기억)를 사용할지 결정합니다.\n- 켜면 컨텍스트가 한도에 도달했을 때 과거 메시지를 자동으로 요약해 장기 기억으로 저장하고, 이후 응답에서 관련 요약을 다시 끌어와 사용합니다.\n- 끄면 컨텍스트를 넘어선 과거 메시지는 프롬프트에 포함되지 않습니다.\n요약 동작 자체의 세부 설정은 기타 봇-장기 기억 항목에서 조정합니다.',
    promptPresetParams:
        '메인 모델로 요청을 보낼 때, 현재 적용 중인 프롬프트 프리셋의 샘플링 파라미터(Temperature, Top P, 페널티 등)로 모델 프리셋의 파라미터를 덮어씁니다.\n모델 프리셋이 실제로 지원하는 파라미터만 덮어쓰며, 모델 프리셋의 추가 파라미터로 직접 지정한 값은 덮어쓰지 않습니다.',
    hypaV3SummarizationMaxConcurrent: '요약을 진행할 때, 설정한 숫자만큼 동시에 요청을 보냅니다.',
    hypaV3EmbeddingMaxConcurrent: '유사도 검색을 진행할 때, 설정한 숫자만큼 동시에 요청을 보냅니다.',
    scrollButtonType:
        '채팅 스크롤 버튼 표시 방식입니다. 4버튼은 맨 위·맨 아래로 이동 버튼을 추가하고, 2버튼은 이전/다음 메시지 이동만, 사용 안 함은 버튼을 숨깁니다.',
    confirmReroll: '메시지를 재생성(reroll)할 때 확인 다이얼로그를 표시합니다.',
    confirmMessageDelete: '삭제할 메시지 종류를 선택한 뒤 확인 다이얼로그를 표시합니다.',
    showPreviousChatSwipeButtons: '과거 채팅 메시지에도 스와이프 이동 버튼을 표시합니다.',
    sendKeyPC: 'PC(데스크톱)에서 메시지를 전송하는 키입니다.',
    sendKeyMobile: '모바일에서 메시지를 전송하는 방식입니다.',
    fixedChatTextarea: '입력창을 화면 하단에 고정해, 채팅을 스크롤해도 항상 같은 자리에 보이게 합니다.',
    clickToEdit: '채팅 메시지를 클릭하면 바로 편집 모드로 진입합니다.',
    enableBlockPartialEdit: '메시지 문단 위에 마우스를 올려서 해당 문단만 따로 편집할 수 있게 합니다.',
    showInputActionBar: '큰 입력창 하단에 복사·초기화·편집기 확대 버튼이 있는 도구 모음을 표시합니다.',
    enableDragPartialEdit: '메시지 텍스트를 드래그로 선택한 뒤 그 부분만 편집할 수 있게 합니다.',
    botSettingAtStart: '캐릭터를 클릭했을 때 채팅 목록이 아닌 캐릭터 설정 페이지를 엽니다.',
    showMenuChatList: '햄버거 메뉴에 현재 캐릭터의 채팅 목록 버튼을 표시합니다.',
    goCharacterOnImport: '캐릭터 카드를 가져온 직후 그 캐릭터로 자동 이동합니다.',
    sideMenuRerollButton: '햄버거 메뉴에 메시지 재생성(리롤) 버튼을 표시합니다.',
    localActivationInGlobalLorebook:
        '캐릭터 로어북 항목에 "이 채팅에서 항상 활성화" 옵션을 표시합니다. 활성화한 항목은 키워드와 관계없이 현재 채팅에서 항상 적용됩니다.',
    requestInfoInsideChat: '채팅 메시지 영역에 LLM 요청 정보(전송된 프롬프트, 토큰 수 등)를 표시할 수 있게 합니다.',
    stickyChatToolbar: '채팅을 스크롤하는 중에도 언제나 툴바 및 요청 정보가 표시되도록 합니다.',
    bulkEnabling: '로어북 편집기에서 여러 항목을 한번에 활성화/비활성화하는 버튼을 표시합니다.',
    showTranslationLoading:
        '번역문이 생성될 때마다 바로 화면에 표시합니다. 번역 모델의 응답 스트리밍이 켜져 있어야 합니다.',
    showTranslationWithSource:
        '원문을 문단 및 대사 단위로 분할해 번역문과 함께 표시합니다. 번역 버튼을 우클릭하면 해당 메시지만 일반 번역 모드로 전환합니다.',
    autoScrollToNewMessage: '새 메시지가 도착하면 채팅을 그 메시지로 자동 스크롤합니다.',
    newMessageButtonStyle: '"새 메시지" 알림 버튼을 화면 어디에 어떤 모양으로 띄울지 선택합니다.',
    createFolderOnBranch: '채팅 분기를 만들 때 폴더를 만들어 원본과 새 채팅을 집어넣습니다.',
    hamburgerButtonBottom: '메뉴 버튼을 사이드바 하단에 배치합니다.',
    hideLeftBarCollapseButton: '좁은 화면에서 좌측 캐릭터 목록을 접는 토글 버튼을 숨깁니다.',
    loreBookDepth:
        '로어북 활성화 키워드를 검색할 때 거슬러 올라갈 메시지 개수입니다. 0을 입력하면 검색을 하지 않습니다.',
    loreBookToken: '로어북이 차지할 수 있는 최대 토큰 수입니다. 한도를 넘으면 우선순위가 낮은 항목부터 잘립니다.',
    assetMaxDifference:
        '지정된 에셋 이름이 에셋 목록에 없을 때, 해당 옵션 수치만큼 글자 수가 다른 에셋을 매칭할 수 있도록 허용합니다.',
    useServerDriveForFileImport:
        '파일을 불러올 때 서버 드라이브 창을 띄웁니다. 설정이 꺼져 있으면 파일 탐색기를 열고, 우클릭으로 서버 드라이브를 열 수 있습니다.',
    returnCSSError: '커스텀 CSS에 오류가 있으면 해당 스타일 위치에 오류 내용을 표시합니다.',
    privacyGuardIdleLock: '아무런 조작 없이 지정한 시간이 지나면 비밀번호 입력 창으로 돌아갑니다.',
    pluginStorageWarningThreshold:
        '전체 플러그인 저장 데이터가 이 용량 이상이면 클라이언트가 접속할 때 경고를 띄워줍니다. 0으로 해두면 항상 경고를 표시하고, 값을 비워두면 비활성화됩니다.',
    claude1HourCaching:
        'Claude 프롬프트 캐시 TTL을 5분 대신 1시간으로 설정합니다. 1시간 캐싱은 캐시 쓰기 비용이 높으므로 주의가 필요합니다.',
    claudeBatching:
        'Claude의 배치(Batch) API를 사용해 여러 요청을 묶어 처리합니다. 비용이 저렴하지만 몇 분~수 시간 지연이 발생합니다.',
    rememberToolUsage:
        '모델이 도구(검색·이미지 생성 등)를 사용한 결과를 채팅에 남기고, 이후 응답에 참고 정보로 활용할 수 있게 합니다. 끄면 도구 결과가 일회성으로 처리됩니다.',
    simplifiedToolUse:
        '도구(tool) 호출 결과를 채팅에 단순화된 형태로 표시합니다. 도구 raw output이 길거나 복잡할 때 가독성을 위해 사용합니다.',
    unrecommendedNewGoogleTrans: '번역 요청 엔드포인트를 구글 번역 모바일 페이지로 변경하는 실험적 옵션입니다.',
    themePresets:
        '현재 "소리 및 디스플레이" 설정(레이아웃, 색상/폰트, 크기, 소리 토글 등)을 묶어 프리셋으로 저장하고 전환합니다. 아래 옵션을 수정하면 현재 프리셋에 자동 반영되며, 버튼을 누르면 프리셋 목록 창이 열려 추가·전환·이름 변경·삭제를 할 수 있습니다.',
    theme: '전체 채팅 화면 레이아웃 테마입니다.',
    waifuWidth: 'Waifulike 테마의 채팅 영역 너비입니다.',
    standardChatWidth: 'PocketRisu Standard 테마에서 메시지 카드의 최대 가로폭입니다.',
    colorScheme: '화면을 표시할 때 사용하는 색 목록입니다.',
    darkMode: '기본 텍스트 색상 테마, 토스트 알림 배경, 메인 테마 색 버튼의 글자색 등을 어두운 테마에 맞게 변경합니다.',
    textColor: '채팅 내용을 표시할 때 사용하는 색 목록입니다.',
    font: '화면을 선택한 글꼴로 표시합니다.',
    customFont: 'public/assets/fonts 폴더 안에 폰트 파일을 넣으면 모든 기기에서 해당 폰트로 화면을 표시할 수 있습니다.',
    UISize: '전체 UI 확대 배율입니다.',
    lineHeight: '메시지 본문의 줄 간격입니다.',
    iconSize: '캐릭터/페르소나 아이콘 크기입니다.',
    textAreaSize: '캐릭터·로어북·프롬프트 등 편집용 텍스트 박스의 높이입니다.',
    textAreaTextSize: '편집용 텍스트 박스 안의 글자 크기입니다.',
    sideBarSize: '사이드바의 너비입니다.',
    assetWidth: '채팅 안 에셋 이미지의 최대 너비입니다.',
    animationDurationMultiplier:
        'UI 전환과 애니메이션의 재생 시간 배율입니다. 0을 입력하면 애니메이션 효과 없이 즉시 UI가 전환됩니다.',
    hideRecentChats: '캐릭터를 선택하지 않았을 때 사이드바에 표시되는 최근 대화 목록을 숨깁니다.',
    hideRealm: '홈 화면의 RisuRealm 신규 캐릭터 섹션을 접힌 상태로 시작해 초기 로딩을 빠르게 합니다.',
    hidePublicStats:
        '포켓리스 통계 서버 및 OpenRouter 요청에 포켓리스 식별자를 전송하고, 메인 화면에 포켓리스 사용자 통계를 표시합니다.',
    showRequestStatus:
        '생성 요청 중 우상단에 진행 상태(요청 중 / 사고 중 / 응답 중 / 멈춤), 사고·응답 토큰 수, 초당 토큰 속도를 알려주는 토스트를 표시합니다.',
    customBackground: 'Waifulike 및 Mobile Chat 테마의 채팅 배경에 사용할 커스텀 이미지입니다.',
    textScreenColor: 'Waifulike 및 Mobile Chat 테마의 메시지 텍스트 영역 배경색을 지정합니다.',
    textBorder: '글자 바깥쪽에 윤곽선을 그려 가독성을 높입니다.',
    showSavingIcon: '데이터를 저장하는 중일 때 화면 우측 상단에 저장 아이콘을 표시합니다.',
    useAdditionalAssetsPreview: '캐릭터의 추가 에셋(이미지/비디오/오디오) 목록을 보여줄 때 미리보기를 표시합니다.',
    unformatQuotes:
        '따옴표로 감싸진 내용에 이탤릭/색상 등의 포맷팅을 적용합니다. 색상은 색상 팔레트 쪽에서 지정할 수 있습니다.',
    blockquoteStyling: '따옴표로 감싸진 내용을 디자인된 스타일로 렌더합니다.',
    cornerBracketStyling: '낫표 등 일본식 문장 부호로 감싸진 내용을 디자인된 스타일로 렌더합니다.',
    customQuotes:
        '따옴표를 다른 문자로 치환합니다. 일본어·한국어 인용 부호처럼 특정 문자를 강제로 쓰고 싶을 때 사용합니다.',
    customQuotesDoubleLeading: '쌍따옴표 시작 자리에 사용할 문자입니다. 예: ", “, 「, «',
    customQuotesDoubleTrailing: '쌍따옴표 끝 자리에 사용할 문자입니다. 예: ", ”, `」`, »',
    customQuotesSingleLeading: "홑따옴표 시작 자리에 사용할 문자입니다. 예: ', ‘, 『",
    customQuotesSingleTrailing: "홑따옴표 끝 자리에 사용할 문자입니다. 예: ', ’, 』",
    notification:
        '새 메시지에 대한 브라우저 알림을 켭니다. 처음 켤 때 브라우저가 권한을 요청할 수 있으며, 권한이 거부되면 옵션이 다시 꺼집니다.',
    UiLanguage: 'UI를 설정된 언어로 표시합니다.',
    translatorLanguage: "응답을 설정된 언어로 번역합니다. '비활성화됨' 으로 설정하면 번역 기능이 꺼집니다.",
    translatorType: '사용할 번역 엔진입니다.',
    sourceLanguage: 'Google 번역 원문 감지를 자동으로 둘지, 특정 언어로 고정할지 선택합니다.',
    htmlTranslation:
        'Firefox(Bergamot) 번역기 사용 시 HTML 마크업까지 번역합니다. 마크업이 깨질 수 있어 일반 텍스트만 번역하려면 끄세요.',
    autoTranslation: '응답이 도착하면 바로 번역을 시작합니다. 끄면 메시지마다 번역 버튼을 눌러야 번역됩니다.',
    translatorPreset: '번역 프롬프트 및 번역 옵션 설정 묶음입니다.',
    moduleName: '화면에 표시되는 모듈 이름으로, 해당 내용은 모델에게 전송되지 않습니다.',
    moduleDescription: '모듈에 대한 소개를 입력하는 곳으로, 해당 내용은 모델에게 전송되지 않습니다.',
    hideChatIcon:
        '채팅 메시지에서 프로필 사진과 이름을 숨깁니다. 정규식이나 백그라운드 임베딩으로 채팅 화면을 직접 꾸밀 때 사용합니다.',
    personaName: '현재 페르소나 이름. 채팅의 `{{user}}` 변수에 들어가며, 캐릭터가 사용자를 부르는 이름이 됩니다.',
    personaNote: '같은 이름의 여러 페르소나를 운용할 때 사용하는 구분용 식별자로, 프롬프트에 포함되지 않습니다.',
    personaDescription: '페르소나 정보. 사용자가 조작하는 캐릭터의 프로필을 입력하는 곳입니다.',
    personaLargePortrait: 'Waifulike 등 일부 테마에서 페르소나 아이콘 대신 큰 초상화를 표시합니다.',
    personaExport: '현재 페르소나를 png 확장자로 내보냅니다.',
    personaDelete:
        '현재 페르소나를 삭제합니다. 페르소나는 캐릭터와 달리 휴지통으로 가지 않고 바로 삭제되니 주의하세요.',
    novelaiToken:
        'NovelAI API에 사용하는 토큰입니다. 텍스트 생성, 이미지 생성 및 음성 합성에 동일한 토큰을 사용할 수 있습니다.',
    maxContextSize:
        '모델에 보낼 입력 토큰의 최대 한도입니다.입력 토큰이 클수록 비용이 늘어나기 때문에 일반적으로 10만 이내를 권장합니다.',
    streamingOverrideHelp: '켜면 답변이 완성될 때까지 기다리지 않고, 생성되는 내용을 전달받을 때마다 바로 표시합니다.',
    decoupledStreamingHelp:
        '요청은 스트리밍으로 보내되 응답은 완성된 뒤 한 번에 표시합니다. 일부 프로바이더의 비스트리밍 출력 제한·타임아웃을 우회하고, 렌더링 부담을 줄입니다.',
    modelPresetToolUseHelp: '이 모델이 도구(MCP)를 호출하도록 허용합니다. 도구 실행 시에는 스트리밍이 꺼집니다.',
    modelPresetProfileReplaceHelp:
        '이 프리셋의 모델을 다른 모델로 교체합니다. 호환되지 않는 설정은 비활성 상태로 보관됩니다.',
    modelPresetDeleteHelp: '이 모델 프리셋 설정을 삭제합니다.',
    modelCapabilityStreamingHelp: '응답을 스트리밍으로 출력할 수 있습니다.',
    modelCapabilityVisionHelp: '컨텍스트에 포함된 이미지를 인식할 수 있습니다.',
    modelCapabilityImageOutputHelp: '이미지를 생성할 수 있습니다.',
    modelCapabilityToolsHelp: 'MCP 및 도구를 사용할 수 있습니다.',
    modelCapabilityJsonHelp: '응답을 JSON 형식으로 반환할 수 있습니다.',
    modelCapabilityReasoningHelp: '추론 기능을 사용할 수 있습니다.',
    modelPresetRequestFormatHelp:
        '엔드포인트가 구현한 요청/응답 프로토콜을 선택합니다. Mistral, Ollama, vLLM 등의 호환 서버는 보통 OpenAI Chat Completions를 사용합니다.',
    modelPresetServiceTierHelp:
        '응답 속도 요금제를 선택합니다. Flex는 저렴한 대신 느리고, Priority는 빠른 대신 비쌉니다. Vertex AI는 global 위치일 때에만 이 값을 지원합니다.',
    modelPresetPromptCacheModeHelp:
        'GPT-5.6 이상 전용. Implicit은 자동 경계를 사용하고 Explicit은 캐시 카드/명시적 경계만 사용합니다.',
    modelPresetLocationHelp:
        'Vertex AI에서 사용할 Google Cloud 위치입니다. 선택한 모델이나 프로젝트가 특정 리전을 요구하지 않으면 `global`을 사용하세요.',
    cloudflareAccountIdHelp:
        'Workers AI API 엔드포인트에 사용할 Cloudflare 계정 식별자입니다. Cloudflare 대시보드에서 확인할 수 있습니다.',
    customFlagHasAudioInputHelp: '모델에 요청을 보낼 때 오디오를 첨부할 수 있게 합니다.',
    customFlagHasAudioOutputHelp: '모델이 생성 오디오를 응답으로 반환할 수 있다고 처리합니다.',
    customFlagHasVideoInputHelp: '모델에 요청을 보낼 때 동영상을 첨부할 수 있게 합니다.',
    customFlagDeepSeekThinkingInputHelp:
        '켜면 마지막 assistant 프리필에 저장된 과거 사고 내용을 `reasoning_content`로 함께 보냅니다. 필요하면 `<think>` 태그의 내용도 사용합니다.',
    customFlagDeepSeekThinkingOutputHelp:
        '켜면 DeepSeek의 사고 내용을 최종 답변과 분리해 표시합니다. `reasoning_content`가 없으면 `<think>` 태그를 사용합니다.',
    modelPresetImageInputHelp: '모델에 요청을 보낼 때 이미지를 첨부할 수 있게 합니다.',
    modelPresetFoldSystemHelp: 'system 역할 프롬프트 블럭을 user 역할로 변환해 보냅니다.',
    modelPresetKeepFirstSystemHelp: 'system 역할을 교체할 때, 맨 앞 system 프롬프트는 변환하지 않고 그대로 둡니다.',
    modelPresetAlternateRoleHelp: '같은 역할 메시지가 여러 개 연속되어 있으면 메시지들을 하나로 합칩니다.',
    modelPresetStartWithUserHelp: '대화가 user 턴으로 시작하지 않을 때 빈 user 턴을 맨 앞에 추가합니다.',
    modelPresetGlobalBindingHelp: '새 채팅의 기본 모델 바인딩으로 사용됩니다.',
    modelPresetGlobalSubBindingHelp: '새 채팅의 기본 보조 모델 바인딩으로 사용됩니다.',
    modelPresetGlobalAuxBindingHelp: '새 채팅의 보조 작업별 프리셋을 따로 지정합니다.',
    modelPresetOverwriteDesc: '현재 전역 기본값을 기존의 모든 채팅방에 적용합니다.',
    modelPresetCacheEnableHelp: '반복되는 프롬프트 앞부분을 Google 서버에 캐시해 입력 토큰 비용을 줄입니다.',
    modelPresetCacheTtlHelp: '서버가 캐시를 보관하는 시간. 유지 시간만큼 보관 비용이 발생합니다.',
    modelPresetCacheExtendHelp: '요청이 캐시에 적중할 때마다 캐시 유지 시간을 연장합니다.',
    modelPresetCacheMinTokensHelp: '전체 프롬프트 토큰이 해당 값보다 작으면 캐시를 생성하지 않습니다.',
    modelPresetCacheGrowthHelp:
        '캐싱되지 않는 프롬프트 뒷부분 내용이 해당 토큰 수를 초과할 때마다 캐시를 다시 생성합니다.',
    modelPresetTestHelp: '이 프리셋으로 메시지를 보내 정상적인 응답을 받을 수 있는지 확인합니다.',
    apiKeyManagerDesc: '여러 프리셋에서 재사용할 API 키를 저장합니다.',
    modelPresetManagerDesc: '요청에 사용할 LLM 모델 정보를 저장합니다.',
    modelPresetPromptPresetFirst: '메인 모델 요청의 최대 컨텍스트 및 응답 크기를 프롬프트 프리셋 값으로 처리합니다.',
    modelPresetPromptParamsFirst: '메인 모델 요청의 프롬프트 프리셋 파라미터를 모델 프리셋보다 우선 적용합니다.',
    modelPresetDefaultMaxContext: '모델 프리셋의 최대 컨텍스트 크기가 비어 있을 때 사용할 기본값입니다.',
    modelPresetDefaultMaxResponse: '모델 프리셋의 최대 응답 크기가 비어 있을 때 사용할 기본값입니다.',
    profileVisibilityLevel: '지원이 종료된 모델 프로필을 카탈로그 목록에서 숨깁니다.',
    maxResponseSize:
        '한 번의 응답에서 받을 최대 출력 토큰 수입니다. 짧으면 응답이 잘리고, 길면 더 비싸지고 모델이 산만해질 수 있습니다.',
    seed: '결정적 응답을 위한 시드. 같은 입력 + 같은 시드 = 거의 같은 응답. 변동성을 없애고 비교 실험할 때 사용. (OpenAI/역프록시/OpenRouter 모델에서만 동작)',
    imageGenerationSeed: '비워둘 경우 랜덤한 값이 전송됩니다.',
    imageReferencePreset: 'NovelAI 생성을 위한 참조 이미지 묶음입니다.',
    imageReferencePresetToggle:
        '이 채팅에서만 이미지 참조 설정을 활성화할 수 있습니다. 우클릭하거나 길게 누르면 해당 참조가 전역으로 적용됩니다.',
    imageCharacterPresets:
        '캐릭터 프리셋은 사용자가 직접 작성할 수 있는 태그 묶음입니다. 각 프리셋은 `###` 헤더 및 줄바꿈으로 구분됩니다.',
    imageGenerationPresetQuickEdit:
        '지정된 세팅 및 프롬프트를 바탕으로 이미지를 생성합니다.\n생성 세팅 및 프리셋 설정 칸을 우클릭하면 프리셋을 편집할 수 있습니다.',
    topK: '토큰 후보 풀의 상위 K개로 제한. 작을수록 보수적(반복적), 클수록 다양한 단어. 보통 40 정도가 균형.',
    minP: '가장 가능성 높은 토큰 확률의 일정 비율 미만 토큰을 잘라냅니다. 0.05~0.1 정도가 일반적.',
    topA: '최상위 토큰 확률의 제곱(또는 비율)에 따라 후보를 동적으로 자릅니다. 0이면 비활성화.',
    repetitionPenalty:
        '이전에 나온 토큰의 등장 확률을 낮춥니다. 1.0이 중립, 1.1 정도가 일반적인 약한 억제. 너무 높이면 자연스러운 단어도 회피해 어색해집니다.',
    reasoningEffort:
        '추론 모델 전용 옵션으로, 얼마나 열심히 추론할지를 나타냅니다. 높을수록 더 깊게 추론하지만 느리고 비쌉니다.',
    verbosity: 'OpenAI 일부 모델의 응답 길이를 제어할 때 사용합니다.',

    hypaV3Description: '하이파메모리 V3는 요약과 벡터 검색을 모두 사용하는 장기 기억 시스템입니다.',
    hypaV3Preset: '하이파메모리 요약 프롬프트 및 설정 묶음입니다.',
    hypaV3EmbeddingModel: '벡터 검색을 수행할 모델을 선택합니다.',
    embeddingApiKey: '임베딩 모델을 호출할 때 사용할 API 키입니다.',
    embeddingCustomURL: '임베딩 모델의 엔드포인트 URL.',
    ttsEnable: '메시지를 음성으로 재생할 수 있도록 TTS 버튼과 관련 설정을 활성화합니다.',
    ttsAutoSpeech:
        '캐릭터 응답이 도착하면 자동으로 음성으로 재생합니다. 모바일 백그라운드 사용 시 브라우저가 차단할 수 있으니, 활성화 후 직접 한 번 화면을 터치해 권한을 부여하세요.',
    ttsReadOnlyQuoted: '응답 전체가 아니라 큰따옴표(") 또는 일본어 낫표(「 」) 안의 텍스트만 음성으로 재생합니다.',
    ttsElevenLabsKey: 'ElevenLabs(`https://elevenlabs.io`) API 키. 무료 플랜·과금 플랜이 있습니다.',
    ttsVoicevoxUrl:
        '로컬에서 실행 중인 VOICEVOX(`https://voicevox.hiroshiba.jp/`) 엔진의 URL (예: `http://localhost:50021`). 일본어 합성에 강점.',
    ttsFishSpeechKey: 'Fish Audio (`https://fish.audio/`) API 키. 멀티-스피커 자연스러운 음성을 제공.',
    naiModel: '이미지를 생성할 때 사용할 모델을 선택합니다. V5의 경우 할당량 제한에 주의하세요.',
    naiResolution: '생성할 이미지 크기 및 비율을 설정합니다. Normal보다 큰 값을 입력하면 Anlas 비용이 발생합니다.',
    naiWidth: '이미지의 가로 크기입니다.',
    naiHeight: '이미지의 세로 크기입니다.',
    naiSampler: '모델별 권장 샘플러는 NovelAI 공식 가이드를 참조하세요.',
    naiNoiseSchedule: 'NAI는 일반적인 경우 karras를 사용합니다.',
    naiSteps: '무작위 노이즈에서 이미지를 완성할 때까지의 단계 수입니다. 28을 초과할 경우 Anlas 비용이 발생합니다.',
    naiCFG: '프롬프트를 얼마나 충실하게 따를지 조정합니다. 일반적으로 5~7 사이의 값을 입력합니다.',
    naiCFGRescale: 'CFG 강도를 조정합니다. 0일 경우 비활성화됩니다.',
    naiReferenceType: '캐릭터 외형, 스타일 또는 둘 다 참조할 수 있습니다. V5에서는 의상만 참조할 수도 있습니다.',
    naiReferenceStrength: '값이 높을수록 참조 이미지를 강하게 따릅니다. 슬라이더 범위는 V4.5가 0~1, V5가 -5~+5입니다.',
    naiReferenceFidelity: '값이 높을수록 참조 이미지를 엄격하게 따릅니다.',
    naiImageReference: '이미지를 생성할 때의 참조 방식을 선택합니다.',
    naiInfoExtracted: '이 바이브 파일에는 추출 정보 값이 여러 개 포함되어 있습니다. 사용할 값을 골라주세요.',
    naiRefStrength: '값이 높을수록 참조 이미지를 강하게 따릅니다.',
    naiVarietyPlus: '같은 프롬프트로 다양한 결과를 출력하는 실험용 기능입니다.',
    naiLegacyUC: '구 버전 부정 프롬프트(legacy unconditional) 처리를 사용합니다.',
    comfyUrl:
        '로컬 ComfyUI 서버 URL (예: `http://localhost:8188`). ComfyUI와의 통신은 Node 서버가 아니라 브라우저에서 진행되므로, 방화벽 포트를 열지 않아도 됩니다.',
    comfyTimeout: 'ComfyUI가 해당 시간 동안 응답을 반환하지 않으면 실패한 것으로 처리합니다.',
    bootBackupReminder: '켜두면 부팅할 때마다 백업 파일을 만들지 묻는 팝업이 표시됩니다.',
    autoBackupSchedule:
        '켜두면 마지막 백업일로부터 지정한 날짜가 지났을 때 자동으로 백업을 진행합니다. 0일을 입력하면 해당 백업만 꺼집니다.',
    systemLogsExplicitOnlyHint: 'console, 미처리 예외, 프레임워크 캡처 제외',
    migrationUpstreamExportDesc: '원본 RisuAI와 호환되는 형식으로 백업을 내보냅니다.',
    migrationUpstreamRestoreDesc: '원본 RisuAI에서 내보낸 로컬 백업 파일로 복원합니다.',
    migrationPartialBackupDesc: '데이터베이스와 필수 이미지만 포함한 작은 로컬 백업을 저장합니다.',
    migrationDatasetExportDesc: '세이브 데이터를 데이터셋 파일로 내보냅니다.',
    backupLocalDownloadDesc: '현재 데이터로 새 백업을 만들어 사용자 기기로 즉시 다운로드합니다.',
    backupLocalRestoreDesc: '사용자 기기의 백업 파일에서 복원합니다.',
    updatePopupGit: 'PocketRisu Kei 폴더에서 실행한 뒤 서버를 재시작하세요.',
    updatePopupDocker: 'docker-compose.yml이 있는 폴더에서 실행하세요.',
    storageOptimizeWhat:
        'DB가 차지하고 있는 공간 중 회수 가능한 공간을 사용 가능 공간으로 되돌립니다. 채팅·캐릭터·설정 등의 데이터는 그대로 유지됩니다.',
    storageWalCleanupWhat: 'WAL 정리는 임시 변경사항을 DB에 통합하고 WAL 파일을 비웁니다.',
    storageHypaCleanupWhat:
        '저장된 하이파메모리 요약과 임베딩 벡터 캐시를 대조하여, 원본 텍스트가 더 이상 존재하지 않는 벡터만 삭제합니다. 요약문과 채팅 데이터는 삭제하지 않습니다.',
    storageInternalOnlyHint: '켜면 기타 시스템·여유 공간까지 디스크 전체 기준으로 표시합니다.',
    storageCharactersDesc: '각 캐릭터의 카드, 미디어, 채팅 용량 근사값을 측정합니다.',
    storageModulesDesc: '각 모듈의 본문과 에셋 용량을 측정합니다.',
    storageRowMainDataDesc: '채팅·캐릭터·모듈 등 대부분의 텍스트가 차지하는 공간입니다.',
    storageRowPluginDataDesc: '플러그인이 직접 저장한 데이터입니다.',
    storageRowLogsDesc: '시스템 및 리퀘스트 로그가 차지하는 공간입니다.',
    storageRowKvAssetsDesc: '캐릭터 카드, 추가 에셋, 페르소나 아이콘 등입니다.',
    storageRowKvInlayDesc:
        '채팅 메시지에 첨부되거나 이미지 생성 기능을 이용해 만들어진 파일로, 인레이 갤러리에서 확인할 수 있습니다.',
    storageDiskOtherDesc: 'OS 및 Kei 외의 다른 프로그램 등이 차지하는 공간입니다.',
    storageRowDriveDesc: '서버 드라이브에 업로드한 파일이 차지하는 공간입니다.',
    storageRowKvUncategorizedDesc:
        '위 분류에 들어가지 않는 스냅샷, 벡터 및 번역 캐시, 임시 DB 파일 등이 차지하는 공간입니다.',
    storageRowReclaimablePagesDesc:
        '저장이나 삭제 등 DB 사용 시에 자연스럽게 발생하는 빈 공간으로, 수동 회수를 통해 정리할 수 있습니다. 정리해도 채팅이나 설정은 지워지지 않습니다.',
    storageRowFileBackupsDesc: '디스크의 backups/ 폴더에 보관된 수동 내보내기 백업 파일입니다.',
    storageOrphanWhat: '캐릭터, 모듈, 페르소나, 이미지 설정 또는 플러그인에서 더 이상 참조하지 않는 저장 미디어입니다.',
    storageOrphanWhen: '삭제 후에는 복구할 수 없으므로 백업 후 정리를 실행하세요.',
    storageOrphanAutoCleanDesc: '서버에 접속할 때마다 자동으로 고아 에셋을 정리합니다.',
    storageBackupsAutoDesc:
        '캐릭터 및 인레이 에셋이 포함되지 않은 빠른 복구용 파일입니다. 5분에 1개씩 자동으로 생성됩니다.',
    backupServerDesc: '캐릭터 에셋과 인레이 이미지를 모두 포함하는 풀 백업입니다.',
    backupLocalDesc: '사용자 기기로 백업을 다운로드하거나 기기 파일에서 복원합니다.',
    migrationDesc:
        '원본 RisuAI(또는 호환 시스템)에서 데이터를 가져오거나 PocketRisu Kei 데이터를 원본 호환 형식으로 내보냅니다.',
    backupSettingsOnlyDesc: '채팅 및 캐릭터 등을 제외한 설정 백업만 내보냅니다.',
    remoteAccessDesc: 'Cloudflare Tunnel을 이용해 다른 기기에서 이 서버에 접속할 수 있습니다.',
    appInstallDesc: 'PocketRisu Kei를 PWA 애플리케이션 형태로 설치할 수 있습니다.',
    exportTranslationCacheDesc: '현재 번역 캐시를 JSON 파일로 저장합니다.',
    importTranslationCacheDesc: 'JSON 파일의 번역 캐시를 서버에 병합합니다.',
    cleanupUnusedTranslationCacheDesc: '채팅이나 요약에서 더 이상 사용하지 않는 캐시를 삭제합니다.',
    requestLogsStorageDesc: '용량이 가득 차면 오래된 리퀘스트 로그부터 삭제됩니다.',
    ttsGptSoVitsServerUrlDescription: 'GPT-SoVITS api_v2.py 서버 주소 (예: http://127.0.0.1:9880)',
    ttsGptSoVitsReferenceAudioPathDescription:
        'GPT-SoVITS 서버에서 접근할 수 있는 경로 (3~10초 길이의 참조 오디오 권장)',
    pluginStorageBackendSaveDesc: 'pluginStorage로 저장됨 · 원본 리스 호환 백업에 포함',
    pluginStorageBackendLocalDesc: 'safeLocalStorage로 저장됨 · 원본 리스 호환 백업에 미포함',
    pluginStorageBackendIdbDesc: 'getLocalPluginStorage로 저장됨 · 원본 리스 호환 백업에 미포함',
    modelPresetCredentialHelp: '사용할 인증 정보를 API 키 목록에서 선택하거나 직접 입력하세요.',
    trashDesc:
        '휴지통에서 삭제된 캐릭터를 복구하거나 영구 삭제할 수 있으며, 휴지통 아이콘을 우클릭해 영구 삭제 일정을 지정할 수 있습니다.',
    popularityLevelDesc: '인기도는 이 캐릭터가 얼마나 인기 있는지를 나타냅니다. 여러가지 요소가 영향을 미칩니다.',
    onboardingHTMLHint:
        '요소에 risu-change-var-name과 risu-change-var-value를 사용해 채팅 변수를 설정하세요. 클릭된 요소에는 .selected 클래스가 붙습니다.',
    privacyGuardMode: '사생활 보호 모드입니다. 지정한 폴더 내부 데이터를 숨기고, 접속할 때마다 비밀번호를 묻습니다.',
}
