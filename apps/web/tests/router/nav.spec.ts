import { defineComponent } from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'
import type { RouteRecordRaw } from 'vue-router'

import router from '@/router'
import { collectNavItems } from '@/router/nav'
beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('router/nav')
  void allure.layer('unit')
  void allure.severity('normal')
})

const page = defineComponent({ template: '<div />' })

describe('collectNavItems', () => {
  it('递归展开嵌套路由，只保留 showInNav 为 true 且带标题的项', () => {
    const routes: RouteRecordRaw[] = [
      {
        path: '/',
        component: page,
        meta: { requiresAuth: true },
        children: [
          {
            path: '',
            name: 'home',
            component: page,
            meta: { showInNav: true, title: 'nav.home', icon: 'mdi-home-outline' },
          },
          {
            path: 'hidden',
            component: page,
            meta: { showInNav: false, title: 'nav.hidden' },
          },
          {
            path: 'tools',
            component: page,
            children: [
              {
                path: 'todos',
                component: page,
                meta: {
                  showInNav: true,
                  title: 'nav.todos',
                  icon: 'mdi-format-list-checks',
                },
              },
              {
                path: 'missing-title',
                component: page,
                meta: { showInNav: true },
              },
            ],
          },
        ],
      },
      {
        path: '/login',
        component: page,
        meta: { requiresAuth: false },
      },
    ]

    expect(collectNavItems(routes)).toEqual([
      { title: 'nav.home', to: '/', icon: 'mdi-home-outline' },
      { title: 'nav.todos', to: '/tools/todos', icon: 'mdi-format-list-checks' },
    ])
  })

  it('缺省或非字符串图标不写入 icon 键', () => {
    const routes: RouteRecordRaw[] = [
      {
        path: '/',
        component: page,
        meta: { showInNav: true, title: 'nav.home' },
      },
      {
        path: '/todos',
        component: page,
        meta: { showInNav: true, title: 'nav.todos', icon: 42 as unknown as string },
      },
    ]

    const items = collectNavItems(routes)

    expect(items).toEqual([
      { title: 'nav.home', to: '/' },
      { title: 'nav.todos', to: '/todos' },
    ])
    expect(items.map((item) => Object.hasOwn(item, 'icon'))).toEqual([false, false])
  })

  it('空父路径下的空子路径解析为根路径', () => {
    const routes: RouteRecordRaw[] = [
      {
        path: '',
        component: page,
        meta: { showInNav: true, title: 'nav.home' },
      },
    ]

    expect(collectNavItems(routes)).toEqual([{ title: 'nav.home', to: '/' }])
  })

  it('保留绝对子路由路径，并且不修改路由配置', () => {
    const routes: RouteRecordRaw[] = [
      {
        path: '/parent',
        component: page,
        children: [
          {
            path: '/absolute',
            component: page,
            meta: { showInNav: true, title: 'nav.absolute' },
          },
        ],
      },
    ]
    const snapshot = structuredClone(routes)

    expect(collectNavItems(routes)).toEqual([{ title: 'nav.absolute', to: '/absolute' }])
    expect(routes).toEqual(snapshot)
  })
})

describe('应用路由 meta', () => {
  it('真实路由注册四个导航子项与两个独立页面，并保留登录页的公开边界', () => {
    const layout = router.options.routes.find((route) => route.path === '/')
    const login = router.options.routes.find((route) => route.path === '/login')

    expect(layout?.meta).toMatchObject({ requiresAuth: true })
    expect(layout?.component).toBeTypeOf('function')
    expect(login?.meta).toMatchObject({ requiresAuth: false })
    expect(login?.meta?.showInNav).toBeUndefined()

    expect(
      layout?.children?.map((route) => ({
        name: route.name,
        path: route.path,
        title: route.meta?.title,
        icon: route.meta?.icon,
        showInNav: route.meta?.showInNav,
        requiresAuth: route.meta?.requiresAuth,
        dynamicImport: typeof route.component === 'function',
      })),
    ).toEqual([
      {
        name: 'home',
        path: '',
        title: 'nav.home',
        icon: 'mdi-home-outline',
        showInNav: true,
        requiresAuth: true,
        dynamicImport: true,
      },
      {
        name: 'todos',
        path: 'todos',
        title: 'nav.todos',
        icon: 'mdi-format-list-checks',
        showInNav: true,
        requiresAuth: true,
        dynamicImport: true,
      },
      {
        name: 'notes',
        path: 'notes',
        title: 'nav.notes',
        icon: 'mdi-notebook-outline',
        showInNav: true,
        requiresAuth: true,
        dynamicImport: true,
      },
      {
        name: 'notes-shared',
        path: 'notes/shared',
        title: 'nav.sharedNotes',
        icon: undefined,
        showInNav: undefined,
        requiresAuth: true,
        dynamicImport: true,
      },
      {
        name: 'notes-styles',
        path: 'notes/styles',
        title: 'nav.noteStyles',
        icon: undefined,
        showInNav: undefined,
        requiresAuth: true,
        dynamicImport: true,
      },
      {
        name: 'notes-graph',
        path: 'notes/graph',
        title: 'nav.notesGraph',
        icon: undefined,
        showInNav: undefined,
        requiresAuth: true,
        dynamicImport: true,
      },
      {
        name: 'calendar',
        path: 'calendar',
        title: 'nav.calendar',
        icon: 'mdi-calendar-outline',
        showInNav: true,
        requiresAuth: true,
        dynamicImport: true,
      },
      {
        name: 'plugin-settings',
        path: 'settings/plugins',
        title: 'nav.pluginSettings',
        icon: undefined,
        showInNav: undefined,
        requiresAuth: true,
        dynamicImport: true,
      },
    ])
    const sharedRoute = layout?.children?.find((route) => route.name === 'notes-shared')
    expect(
      sharedRoute?.children?.map((child) => ({
        name: child.name,
        path: child.path,
        requiresAuth: child.meta?.requiresAuth,
        dynamicImport: typeof child.component === 'function',
      })),
    ).toEqual([
      {
        name: 'notes-shared-detail',
        path: ':id',
        requiresAuth: true,
        dynamicImport: true,
      },
    ])
  })

  it('真实路由只生成页面导航，不包含已移除的便签地址', () => {
    expect(collectNavItems(router.options.routes)).toEqual([
      { title: 'nav.home', to: '/', icon: 'mdi-home-outline' },
      { title: 'nav.todos', to: '/todos', icon: 'mdi-format-list-checks' },
      { title: 'nav.notes', to: '/notes', icon: 'mdi-notebook-outline' },
      { title: 'nav.calendar', to: '/calendar', icon: 'mdi-calendar-outline' },
    ])
    expect(router.hasRoute('sticky-notes')).toBe(false)
  })

  it('执行业务页面的懒加载并解析出组件', async () => {
    const layout = router.options.routes.find((route) => route.path === '/')
    const sharedDetail = layout?.children
      ?.find((child) => child.name === 'notes-shared')
      ?.children?.find((child) => child.name === 'notes-shared-detail')
    const lazyRoutes = [
      'todos',
      'notes',
      'calendar',
      'plugin-settings',
      'notes-graph',
      'notes-shared',
      'notes-styles',
    ]
      .map((name) => layout?.children?.find((child) => child.name === name))
      .concat(sharedDetail)
      .map((route) => {
        expect(route?.component).toBeTypeOf('function')
        return route?.component as () => Promise<{ default: object }>
      })

    const modules = await Promise.all(lazyRoutes.map((load) => load()))

    expect(modules).toHaveLength(8)
    for (const module of modules) {
      expect(module.default).toBeTypeOf('object')
    }
  })
})
