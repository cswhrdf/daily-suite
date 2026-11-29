import { describe, expect, it } from 'vitest'

import router from '@/router'

describe('便签入口', () => {
  it('便签只作为全局抽屉动作存在，不注册独立页面路由', () => {
    const layout = router.options.routes.find((route) => route.path === '/')

    expect(router.hasRoute('sticky-notes')).toBe(false)
    expect(layout?.children?.map((route) => route.path)).toEqual(['', 'todos', 'calendar'])
  })
})
