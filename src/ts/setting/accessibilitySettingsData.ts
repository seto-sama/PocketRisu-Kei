import { additionalChatLoadPages, initialChatLoadPages } from '../chatLoadPages'
import { settingGroup } from './boundSetting'
import type { SettingItem } from './types'
import { getCurrentChat, getStickyChatToolbarVariant, loadTogglesFromChat } from '../storage/database.svelte'
import { syncMobileBackNavigationGuard } from '../mobileBackNavigation'

const setting = settingGroup('acc')
export const accessibilityEditingItems: SettingItem[] = [
  setting('check', 'confirmReroll', { keywords: ['reroll', 'regenerate', 'confirm', 'message'] }),
  setting('check', 'confirmMessageDelete', { keywords: ['delete', 'remove', 'confirm', 'message'] }),
  setting('check', 'showPreviousChatSwipeButtons', {
    keywords: ['previous', 'chat', 'swipe', 'alternate', 'greeting', 'message'],
  }),
  setting('check', 'clickToEdit', { keywords: ['click', 'edit', 'message'] }),
  setting('check', 'enableBlockPartialEdit', { keywords: ['partial', 'edit', 'block', 'hover'] }),
  setting('check', 'enableDragPartialEdit', { keywords: ['partial', 'edit', 'drag', 'selection'] }),
  setting('check', 'showInputActionBar', {
    keywords: ['input', 'action', 'bar', 'toolbar', 'copy', 'reset', 'expand', 'editor'],
  }),
]

export const accessibilityScrollItems: SettingItem[] = [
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
  setting('check', 'stickyChatToolbar', {
    condition: ctx => getStickyChatToolbarVariant(ctx.db.theme) !== null,
    keywords: ['sticky', 'chat', 'toolbar', 'request', 'info', 'scroll'],
  }),
  setting('check', 'fixedChatTextarea', { keywords: ['fixed', 'chat', 'textarea', 'input'] }),
  setting('slider', 'chatLoadInitialPages', {
    setValue: (db, value) => {
      db.chatLoadInitialPages = initialChatLoadPages(value)
    },
    options: { min: 10, max: 60, step: 1 },
    keywords: ['chat', 'load', 'initial', 'pages', 'scroll', 'message', 'count'],
  }),
  setting('slider', 'chatLoadAdditionalPages', {
    setValue: (db, value) => {
      db.chatLoadAdditionalPages = additionalChatLoadPages(value)
    },
    options: { min: 5, max: 30, step: 1 },
    keywords: ['chat', 'load', 'additional', 'pages', 'scroll', 'message', 'count'],
  }),
]

export const accessibilityChatPanelItems: SettingItem[] = [
  setting('check', 'showModelInSidebar', { keywords: ['sidebar', 'model', 'show', 'select'] }),
  setting('check', 'showPresetInSidebar', { keywords: ['sidebar', 'preset', 'show', 'select'] }),
  setting('check', 'showPersonaInSidebar', { keywords: ['sidebar', 'persona', 'binding', 'show'] }),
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
  setting('check', 'showModuleSidebar', { keywords: ['sidebar', 'module', 'show', 'select'] }),
]

export const accessibilityInputItems: SettingItem[] = [
  setting('check', 'showMenuChatList', { keywords: ['menu', 'chat', 'list', 'show'] }),
  setting('check', 'sideMenuRerollButton', { keywords: ['side', 'menu', 'reroll', 'button'] }),
]

export const accessibilityMenuBarItems: SettingItem[] = [
  setting('check', 'hamburgerButtonBottom', {
    keywords: ['hamburger', 'button', 'bottom', 'menu', 'sidebar', 'accessibility'],
  }),
  setting('check', 'hideLeftBarCollapseButton', {
    keywords: ['left', 'bar', 'collapse', 'toggle', 'mobile', 'sidebar', 'hide'],
  }),
]

export const accessibilityOtherItems: SettingItem[] = [
  setting('check', 'botSettingAtStart', { keywords: ['bot', 'setting', 'start', 'open'] }),
  setting('check', 'goCharacterOnImport', { keywords: ['character', 'import', 'navigate'] }),
  setting('check', 'createFolderOnBranch', { keywords: ['create', 'folder', 'branch'] }),
  setting('check', 'keiClipboard', { keywords: ['clipboard', 'copy', 'paste', 'history', 'privacy', 'leak'] }),
  setting('check', 'keepSessionAlive', { keywords: ['session', 'alive', 'sound', 'browser', 'background'] }),
  setting('check', 'disableMobileBackNavigation', {
    keywords: ['mobile', 'browser', 'back', 'navigation', 'history', 'disable'],
    onChange: enabled => syncMobileBackNavigationGuard(Boolean(enabled), true),
  }),
]
