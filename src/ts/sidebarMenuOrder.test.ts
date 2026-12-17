import { describe, expect, it } from 'vitest'
import {
  SIDEBAR_MENU_BOOKMARKS,
  SIDEBAR_MENU_DRIVE,
  SIDEBAR_MENU_CHARACTERS,
  SIDEBAR_MENU_HOME,
  SIDEBAR_MENU_SETTINGS,
  normalizeSidebarMenuOrder,
} from './sidebarMenuOrder'

describe('sidebar menu ordering', () => {
  it('inserts new core entries before settings in an existing saved order', () => {
    expect(normalizeSidebarMenuOrder([SIDEBAR_MENU_HOME, SIDEBAR_MENU_CHARACTERS, SIDEBAR_MENU_SETTINGS])).toEqual([
      SIDEBAR_MENU_HOME,
      SIDEBAR_MENU_CHARACTERS,
      SIDEBAR_MENU_BOOKMARKS,
      SIDEBAR_MENU_DRIVE,
      SIDEBAR_MENU_SETTINGS,
    ])
  })
})
