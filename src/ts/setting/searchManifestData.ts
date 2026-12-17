import { language } from 'src/lang'
import { SettingsRoute, type SettingsRouteValue } from '../routing'

export interface ManualSearchEntry {
  id: string
  label: () => string
  help?: () => string
  keywords: string[]
  route: SettingsRouteValue
  subTab?: number
}
type SearchItem = [id: string, label: () => string, keywords: string[], subTab?: number, help?: () => string]

function page(route: SettingsRouteValue, ...items: SearchItem[]): ManualSearchEntry[] {
  return items.map(([id, label, keywords, subTab, help]) => ({
    id: 'manual.' + id,
    route,
    label,
    keywords,
    ...(subTab === undefined ? {} : { subTab }),
    ...(help && { help }),
  }))
}

export const searchManifestEntries: ManualSearchEntry[] = [
  ...page(
    SettingsRoute.ModelPreset,
    ['page.modelPreset', () => language.modelPresetMenu, ['model preset', 'preset', '모델 프리셋', '프리셋'], 0],
    ['modelPreset.keys', () => language.apiKeyManagerMenu, ['api key', 'credential', 'api 키'], 1],
    [
      'modelPreset.options',
      () => language.modelPresetTabOptions,
      ['model options', 'registry', '모델 설정', '레지스트리'],
      2,
    ],
  ),
  ...page(
    SettingsRoute.PromptPreset,
    ['page.promptPreset', () => language.promptPresetMenu, ['prompt preset', '프롬프트 프리셋'], 0],
    ['promptPreset.prompt', () => language.prompt, ['prompt block', 'role', '프롬프트 블록', '역할'], 1],
    ['promptPreset.advanced', () => language.advancedSettings, ['prompt template', 'legacy', '프롬프트 템플릿'], 2],
    ['promptPreset.regex', () => language.regexScript, ['regex', 'regexp', '정규식'], 3],
  ),
  ...page(SettingsRoute.Persona, ['page.persona', () => language.persona, ['persona', 'user profile', '페르소나']]),
  ...page(
    SettingsRoute.OtherBots,
    ['otherBots.memory', () => language.longTermMemory, ['memory', 'hypa', 'embedding', '장기 기억', '메모리'], 0],
    ['otherBots.tts', () => 'TTS', ['tts', 'voice', 'speech', '음성', '보이스'], 1],
    ['otherBots.image', () => language.imageGeneration, ['image generation', 'stable diffusion', '이미지 생성'], 2],
    [
      'otherBots.imageReference',
      () => language.imageSettings.imageReference,
      ['image reference', 'vibe transfer', 'precise reference', '이미지 참조', '바이브', '레퍼런스'],
      3,
    ],
  ),
  ...page(
    SettingsRoute.Language,
    ['page.language', () => language.language, ['language', 'translation', '언어', '번역'], 0],
    ['language.cache', () => language.translationCache, ['translation cache', '번역 캐시'], 1],
  ),
  ...page(
    SettingsRoute.Addons,
    ['addons.plugin', () => language.plugin, ['plugin', '플러그인'], 0],
    ['addons.module', () => language.module.plural, ['module', '모듈'], 1],
    [
      'addons.moduleModelBinding',
      () => language.moduleModelBindingEnable,
      ['module model binding', 'per-module model', '모듈별 모델', '모듈 모델 바인딩'],
      1,
    ],
    ['addons.mcp', () => 'MCP', ['mcp', 'model context protocol'], 2],
  ),
  ...page(SettingsRoute.Display, [
    'display.sound',
    () => language.soundAndNotification,
    ['sound', 'notification', 'volume', '소리', '알림'],
    3,
  ]),
  ...page(
    SettingsRoute.Hotkeys,
    ['page.hotkeys', () => language.hotkey, ['hotkey', 'shortcut', '단축키', '핫키'], 0],
    [
      'hotkeys.mobile',
      () => language.hotkeyMobile,
      ['gesture', 'shake', 'finger tap', '제스처', '흔들기', '손가락'],
      2,
    ],
  ),
  ...page(SettingsRoute.Advanced, [
    'page.advanced',
    () => language.advancedSettings,
    ['advanced', 'developer', '고급', '개발자'],
  ]),
  ...page(
    SettingsRoute.InlayImageGallery,
    ['inlay.images', () => language.inlayGallery.inlayImageList, ['inlay image', '인레이 이미지'], 0],
    ['inlay.media', () => language.inlayGallery.inlayMediaList, ['inlay media', 'video', 'audio', '인레이 미디어'], 1],
  ),
  ...page(SettingsRoute.RemoteAccess, [
    'page.remote',
    () => language.connectionManagement,
    ['remote access', 'network', 'tailscale', '원격 접속', '연결'],
  ]),
  ...page(
    SettingsRoute.System,
    ['system.dashboard', () => language.systemDashboard, ['dashboard', 'storage', 'disk', '대시보드', '용량'], 0],
    ['system.backups', () => language.systemBackups, ['backup', 'restore', 'export', '백업', '복원', '내보내기'], 1],
    [
      'system.backups.settingsExport',
      () => language.backupSettingsOnly,
      ['settings export', 'settings backup', '설정 내보내기', '설정 백업'],
      1,
      () => language.help.backupSettingsOnlyDesc,
    ],
    ['system.pluginStorage', () => language.pluginStorageTab, ['plugin storage', '플러그인 저장소'], 2],
  ),
  ...page(
    SettingsRoute.AdminAndStats,
    ['admin.systemLogs', () => language.systemLogs, ['system log', 'error log', '시스템 로그'], 0],
    ['admin.requestLogs', () => 'Request Logs', ['request log', 'api call', '요청 로그', '리퀘스트 로그'], 1],
    ['admin.usage', () => 'Usage', ['usage', 'token', 'statistics', '사용량', '통계'], 2],
  ),
  ...page(SettingsRoute.Files, ['page.files', () => language.files, ['files', 'assets', '파일']]),
]
