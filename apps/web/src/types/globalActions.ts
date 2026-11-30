import type { RouteLocationRaw } from 'vue-router'

export type QuickAddType = 'sticky-note' | 'todo' | 'event'
export type RoutedQuickAddType = Exclude<QuickAddType, 'sticky-note'>

/** 待办与日程快捷新建落到现有页面；便签由全局抽屉处理。 */
export function quickAddLocation(type: RoutedQuickAddType, date: string): RouteLocationRaw {
  if (type === 'todo') {
    return { path: '/todos', query: { create: '1' } }
  }
  return { path: '/calendar', query: { create: '1', date } }
}
