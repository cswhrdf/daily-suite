import { beforeEach, describe, expect, it } from 'vitest'

import router from '@/router'
beforeEach(() => {
  void allure.epic('便签')
  void allure.feature('views/StickyNotesView')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('便签入口', () => {
  it('便签只作为全局抽屉动作存在，不注册独立页面路由', () => {
    const layout = router.options.routes.find((route) => route.path === '/')

    expect(router.hasRoute('sticky-notes')).toBe(false)
    expect(layout?.children?.map((route) => route.path)).toEqual([
      '',
      'todos',
      'notes',
      'notes/shared',
      'notes/styles',
      'notes/shared/:id',
      'notes/graph',
      'calendar',
      'settings/plugins',
    ])
  })
})
