import { settingGroup } from './boundSetting'
import type { SettingItem } from './types'
import { getCurrentChat, getStickyChatToolbarVariant, loadTogglesFromChat } from '../storage/database.svelte'
import { syncMobileBackNavigationGuard } from '../mobileBackNavigation'

const setting = settingGroup('acc')
export const accessibilitySettingsItems: SettingItem[] = [
  setting('check', 'confirmReroll', { keywords: ['reroll', 'regenerate', 'confirm', 'message'] }),
  setting('check', 'confirmMessageDelete', { keywords: ['delete', 'remove', 'confirm', 'message'] }),
  setting('check', 'showPreviousChatSwipeButtons', {
    keywords: ['previous', 'chat', 'swipe', 'alternate', 'greeting', 'message'],
  }),
  setting('check', 'fixedChatTextarea', { keywords: ['fixed', 'chat', 'textarea', 'input'] }),
  setting('check', 'clickToEdit', { keywords: ['click', 'edit', 'message'] }),
  setting('check', 'enableBlockPartialEdit', { keywords: ['partial', 'edit', 'block', 'hover'] }),
  setting('check', 'showInputActionBar', {
    keywords: ['input', 'action', 'bar', 'toolbar', 'copy', 'reset', 'expand', 'editor'],
  }),
  setting('check', 'enableDragPartialEdit', { keywords: ['partial', 'edit', 'drag', 'selection'] }),
  setting('check', 'botSettingAtStart', { keywords: ['bot', 'setting', 'start', 'open'] }),
  setting('check', 'showMenuChatList', { keywords: ['menu', 'chat', 'list', 'show'] }),
  setting('check', 'goCharacterOnImport', { keywords: ['character', 'import', 'navigate'] }),
  setting('check', 'sideMenuRerollButton', { keywords: ['side', 'menu', 'reroll', 'button'] }),
  setting('check', 'autoScrollToNewMessage', { keywords: ['auto', 'scroll', 'new', 'message'] }),
  setting('select', 'newMessageButtonStyle', {
    options: {
      selectOptions: [
        { value: 'off', labelKey: 'newMessageButtonDisabled' },
        { value: 'bottom-center', labelKey: 'newMessageButtonBottomCenter' },
        { value: 'bottom-right', labelKey: 'newMessageButtonBottomRight' },
        { value: 'bottom-left', labelKey: 'newMessageButtonBottomLeft' },
        { value: 'floating-circle', labelKey: 'newMessageButtonFloatingCircle' },
        { value: 'right-center', labelKey: 'newMessageButtonRightCenter' },
        { value: 'top-bar', labelKey: 'newMessageButtonTopBar' },
      ],
    },
  }),
  setting('check', 'stickyChatToolbar', {
    condition: ctx => getStickyChatToolbarVariant(ctx.db.theme) !== null,
    keywords: ['sticky', 'chat', 'toolbar', 'request', 'info', 'scroll'],
  }),
  setting('slider', 'chatLoadInitialPages', {
    options: { min: 10, max: 60, step: 1 },
    keywords: ['chat', 'load', 'initial', 'pages', 'scroll', 'message', 'count'],
  }),
  setting('slider', 'chatLoadAdditionalPages', {
    options: { min: 5, max: 30, step: 1 },
    keywords: ['chat', 'load', 'additional', 'pages', 'scroll', 'message', 'count'],
  }),
  setting('check', 'createFolderOnBranch', { keywords: ['create', 'folder', 'branch'] }),
  setting('check', 'hamburgerButtonBottom', {
    keywords: ['hamburger', 'button', 'bottom', 'menu', 'sidebar', 'accessibility'],
  }),
  setting('check', 'hideLeftBarCollapseButton', {
    keywords: ['left', 'bar', 'collapse', 'toggle', 'mobile', 'sidebar', 'hide'],
  }),
  setting('select', 'scrollButtonType', {
    options: {
      selectOptions: [
        { value: 'four', labelKey: 'scrollButtonTypeFour' },
        { value: 'two', labelKey: 'scrollButtonTypeTwo' },
        { value: 'off', labelKey: 'scrollButtonTypeOff' },
      ],
    },
    keywords: ['scroll', 'button', 'navigate', 'message'],
  }),
  setting('check', 'showModelInSidebar', { keywords: ['sidebar', 'model', 'show', 'select'] }),
  setting('check', 'showPresetInSidebar', { keywords: ['sidebar', 'preset', 'show', 'select'] }),
  setting('check', 'showPersonaInSidebar', { keywords: ['sidebar', 'persona', 'binding', 'show'] }),
  setting('check', 'showModuleSidebar', { keywords: ['sidebar', 'module', 'show', 'select'] }),
  setting('check', 'keiClipboard', { keywords: ['clipboard', 'copy', 'paste', 'history', 'privacy', 'leak'] }),
  setting('check', 'keepSessionAlive', { keywords: ['session', 'alive', 'sound', 'browser', 'background'] }),
  setting('check', 'disableMobileBackNavigation', {
    keywords: ['mobile', 'browser', 'back', 'navigation', 'history', 'disable'],
    onChange: enabled => syncMobileBackNavigationGuard(Boolean(enabled), true),
  }),
  setting('check', 'disableToggleBinding', {
    options: { reverse: true },
    keywords: ['sidebar', 'toggle', 'binding', 'chat', 'show'],
    onChange: disabled => {
      if (!disabled) {
        const chat = getCurrentChat()
        if (chat) loadTogglesFromChat(chat)
      }
    },
  }),
]

// The flat array above stays the source of truth and search index.
const pick = (ids: string[]): SettingItem[] =>
  ids.map(id => accessibilitySettingsItems.find(i => i.id === id)).filter((i): i is SettingItem => !!i)
export const accessibilityEditingItems = pick([
  'acc.confirmReroll',
  'acc.confirmMessageDelete',
  'acc.showPreviousChatSwipeButtons',
  'acc.clickToEdit',
  'acc.enableBlockPartialEdit',
  'acc.enableDragPartialEdit',
  'acc.showInputActionBar',
])

export const accessibilityScrollItems = pick([
  'acc.autoScrollToNewMessage',
  'acc.newMessageButtonStyle',
  'acc.scrollButtonType',
  'acc.stickyChatToolbar',
  'acc.fixedChatTextarea',
  'acc.chatLoadInitialPages',
  'acc.chatLoadAdditionalPages',
])

export const accessibilityChatPanelItems = pick([
  'acc.showModelInSidebar',
  'acc.showPresetInSidebar',
  'acc.showPersonaInSidebar',
  'acc.disableToggleBinding',
  'acc.showModuleSidebar',
])

export const accessibilityInputItems = pick(['acc.showMenuChatList', 'acc.sideMenuRerollButton'])
export const accessibilityMenuBarItems = pick(['acc.hamburgerButtonBottom', 'acc.hideLeftBarCollapseButton'])
export const accessibilityOtherItems = pick([
  'acc.botSettingAtStart',
  'acc.goCharacterOnImport',
  'acc.createFolderOnBranch',
  'acc.keiClipboard',
  'acc.keepSessionAlive',
  'acc.disableMobileBackNavigation',
])
