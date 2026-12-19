import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/api/errors'
import type { Note } from '@/api/notes'
import { useNotesStore } from '@/stores/notes'
import NotesGraphView from '@/views/NotesGraphView.vue'

import { copyMarkdownNoteFixtures, folderFixtures } from '../fixtures/entities'
import { at } from '../utils/data'

function apiError(message: string): ApiError {
  return new ApiError('network', 'apiErrors.network', message, null)
}

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('views/NotesGraphView')
  void allure.layer('unit')
  void allure.severity('normal')
})

const display = vi.hoisted(() => ({ smAndDown: false }))
vi.mock('vuetify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vuetify')>()
  return { ...actual, useDisplay: () => ({ smAndDown: display.smAndDown }) }
})

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  listFolders: vi.fn(),
}))

vi.mock('@/api/notes', () => ({
  list: mocks.list,
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  move: vi.fn(),
  remove: vi.fn(),
  listShared: vi.fn(),
  listSharedNext: vi.fn(),
  getShared: vi.fn(),
  getSharedIndex: vi.fn(),
  copyShared: vi.fn(),
}))
vi.mock('@/api/folders', () => ({ list: mocks.listFolders }))
vi.mock('@/components/notes/NotesGraphCanvas.vue', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      name: 'NotesGraphCanvas',
      props: {
        graph: { type: Object, required: true },
        focusId: { type: Number, default: null },
        ariaLabel: { type: String, default: '' },
        scope: { type: String, default: 'local' },
      },
      emits: ['open-note', 'hover-note'],
      render(): ReturnType<typeof h> {
        return h('div', { 'data-test': 'notes-graph-canvas' })
      },
    }),
  }
})

/** 互链夹具：note1 → note2，note2 → note1、note3。焦点 note1 时三态关系齐全。 */
function linkedNotes(): Note[] {
  const notes = copyMarkdownNoteFixtures()
  notes[0] = { ...at(notes, 0), content_md: '参考 [[会议清单]]。' }
  notes[1] = { ...at(notes, 1), content_md: '- 回顾 [[项目决策记录]]\n- 参考 [[阅读摘记]]' }
  return notes
}

async function makeRouter(initialPath = '/notes/graph?note=1'): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/notes/graph', component: { template: '<div />' } },
      { path: '/notes', component: { template: '<div />' } },
    ],
  })
  await router.push(initialPath)
  await router.isReady()
  return router
}

interface MountedGraph {
  wrapper: VueWrapper
  store: ReturnType<typeof useNotesStore>
  router: Router
}

interface CanvasProps {
  graph: { nodes: { id: number; title: string }[]; edges: { source: number; target: number }[] }
  focusId: number | null
  ariaLabel: string
  scope: string
}

function canvasProps(wrapper: VueWrapper): CanvasProps {
  const canvas = wrapper.getComponent({ name: 'NotesGraphCanvas' })
  return canvas.props() as CanvasProps
}

function emitOpenNote(wrapper: VueWrapper, id: number): void {
  const canvas = wrapper.getComponent({ name: 'NotesGraphCanvas' })
  const emitter = canvas.vm as unknown as { $emit: (event: string, payload: number) => void }
  emitter.$emit('open-note', id)
}

async function mountGraph(initialPath?: string): Promise<MountedGraph> {
  const pinia: Pinia = createPinia()
  setActivePinia(pinia)
  const store = useNotesStore()
  const router = await makeRouter(initialPath)
  const wrapper = mount(NotesGraphView, {
    attachTo: document.body,
    global: { plugins: [pinia, router] },
  })
  await flushPromises()
  return { wrapper, store, router }
}

beforeEach(() => {
  display.smAndDown = false
  mocks.list.mockReset()
  mocks.listFolders.mockReset()
  mocks.list.mockResolvedValue(linkedNotes())
  mocks.listFolders.mockResolvedValue(folderFixtures.map((folder) => ({ ...folder })))
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('NotesGraphView', () => {
  it('无笔记时显示空态，焦点与关系列表为空，按钮跳转笔记页新建', async () => {
    mocks.list.mockResolvedValue([])
    mocks.listFolders.mockResolvedValue([])
    const { wrapper, router } = await mountGraph()

    expect(wrapper.text()).toContain('还没有笔记')
    expect(wrapper.find('[data-test="notes-graph-canvas"]').exists()).toBe(false)

    // 空态下焦点为空，标题与关系列表兜底为空（覆盖渲染路径的 null 分支）。
    const vm = wrapper.vm as unknown as {
      focusId: number | null
      focusTitle: string
      backlinkNodes: unknown[]
      outlinkNodes: unknown[]
      indirectNodes: unknown[]
      relationById: ReadonlyMap<number, string>
      ariaLabel: string
    }
    expect(vm.focusId).toBeNull()
    expect(vm.focusTitle).toBe('')
    expect(vm.backlinkNodes).toEqual([])
    expect(vm.outlinkNodes).toEqual([])
    expect(vm.indirectNodes).toEqual([])
    expect(vm.relationById.size).toBe(0)
    expect(vm.ariaLabel).toContain('共 0 篇笔记')

    await wrapper.get('[data-test="notes-graph-create"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
    })
    wrapper.unmount()
  })

  it('渲染画布组件、副标题与按关系分组的旁路清单', async () => {
    const { wrapper } = await mountGraph()

    expect(wrapper.findAll('[data-test="notes-graph-canvas"]')).toHaveLength(1)
    const props = canvasProps(wrapper)
    expect(props.graph.nodes).toHaveLength(3)
    expect(props.graph.edges).toHaveLength(3)
    expect(props.focusId).toBe(1)
    expect(props.scope).toBe('all')
    expect(props.ariaLabel).toContain('共 3 篇笔记、3 条引用')

    const subtitle = wrapper.get('[data-test="notes-graph-subtitle"]')
    expect(subtitle.text()).toContain('全部笔记')
    expect(subtitle.text()).toContain('3 篇笔记')
    expect(subtitle.text()).toContain('3 条引用')
    const legend = wrapper.findAll('.notes-graph-legend li')
    expect(legend).toHaveLength(5)
    expect(legend.map((item) => item.text())).toContain('2 跳邻居')
    expect(legend.map((item) => item.text())).toContain('社区（外环色）')

    // 旁路清单：反向链接 note2、出链 note2、2 跳 note3。
    const bypass2 = wrapper.findAll('[data-test="graph-bypass-2"]')
    expect(bypass2).toHaveLength(2)
    for (const link of bypass2) {
      expect(link.attributes('data-relation')).toBe('backlink')
    }
    const bypass3 = wrapper.findAll('[data-test="graph-bypass-3"]')
    expect(bypass3).toHaveLength(1)
    expect(bypass3[0]?.attributes('data-relation')).toBe('indirect')
    expect(wrapper.findAll('.notes-graph-bypass-group').length).toBeGreaterThan(0)
    wrapper.unmount()
  })

  it('默认进入全部笔记范围，可切换回当前笔记视图', async () => {
    const { wrapper } = await mountGraph()

    expect(canvasProps(wrapper).scope).toBe('all')
    expect(wrapper.get('[data-test="notes-graph-subtitle"]').text()).toContain('全部笔记')

    await wrapper.get('[data-test="notes-graph-scope-local"]').trigger('click')
    await flushPromises()
    expect(canvasProps(wrapper).scope).toBe('local')
    expect(wrapper.get('[data-test="notes-graph-subtitle"]').text()).toContain('当前笔记')
    expect(canvasProps(wrapper).ariaLabel).toContain('项目决策记录')
    expect(canvasProps(wrapper).graph.nodes).toHaveLength(3)
    wrapper.unmount()
  })

  it('点击旁路链接跳转到笔记页深链', async () => {
    const { wrapper, router } = await mountGraph()

    await at(wrapper.findAll('[data-test="graph-bypass-2"]'), 0).trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
      expect(router.currentRoute.value.query['note']).toBe('2')
    })

    await router.push('/notes/graph?note=1')
    await flushPromises()
    await at(wrapper.findAll('[data-test="graph-bypass-2"]'), 1).trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query['note']).toBe('2')
    })

    await router.push('/notes/graph?note=1')
    await flushPromises()
    await wrapper.get('[data-test="graph-bypass-3"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
      expect(router.currentRoute.value.query['note']).toBe('3')
    })
    wrapper.unmount()
  })

  it('画布节点点击事件跳转到对应笔记', async () => {
    const { wrapper, router } = await mountGraph()

    emitOpenNote(wrapper, 2)
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
      expect(router.currentRoute.value.query['note']).toBe('2')
    })
    wrapper.unmount()
  })

  it('移动端不渲染画布，降级为当前笔记卡片与邻接列表', async () => {
    display.smAndDown = true
    const { wrapper, router } = await mountGraph()

    expect(wrapper.find('[data-test="notes-graph-canvas"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="notes-graph-scope-all"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('项目决策记录')
    expect(wrapper.find('[data-test="graph-mobile-backlink-2"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="graph-mobile-outlink-2"]').exists()).toBe(true)

    await wrapper.get('[data-test="graph-mobile-backlink-2"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query['note']).toBe('2')
    })

    await router.push('/notes/graph?note=1')
    await flushPromises()
    await wrapper.get('[data-test="graph-mobile-outlink-2"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.query['note']).toBe('2')
    })
    wrapper.unmount()
  })

  it('未选中笔记进入全部笔记图谱时不设焦点、不显示当前标记并列出全部节点', async () => {
    const { wrapper, router } = await mountGraph('/notes/graph')

    const props = canvasProps(wrapper)
    expect(props.focusId).toBeNull()
    expect(props.scope).toBe('all')
    expect(props.graph.nodes).toHaveLength(3)
    expect(props.ariaLabel).toContain('共 3 篇笔记、3 条引用')
    expect(
      wrapper.get('[data-test="notes-graph-scope-local"]').attributes('disabled'),
    ).toBeDefined()

    const vm = wrapper.vm as unknown as {
      focusTitle: string
      backlinkNodes: unknown[]
      outlinkNodes: unknown[]
      indirectNodes: unknown[]
      relationById: ReadonlyMap<number, string>
    }
    expect(vm.focusTitle).toBe('')
    expect(vm.backlinkNodes).toEqual([])
    expect(vm.outlinkNodes).toEqual([])
    expect(vm.indirectNodes).toEqual([])
    expect(vm.relationById.get(1)).toBe('indirect')

    const bypassLinks = wrapper.findAll('[data-test^="graph-bypass-"]')
    expect(bypassLinks).toHaveLength(3)
    for (const link of bypassLinks) {
      expect(link.attributes('data-relation')).toBe('indirect')
    }

    await at(bypassLinks, 0).trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
      expect(router.currentRoute.value.query['note']).toBe('1')
    })
    wrapper.unmount()
  })

  it('移动端未选中笔记时不显示当前笔记卡片', async () => {
    display.smAndDown = true
    const { wrapper } = await mountGraph('/notes/graph')

    expect(wrapper.find('.notes-graph-mobile-current').exists()).toBe(false)
    expect(wrapper.findAll('[data-test^="graph-bypass-"]')).toHaveLength(3)
    wrapper.unmount()
  })

  it('深链 note 参数确定焦点，无效参数回退到列表第一篇', async () => {
    const { wrapper } = await mountGraph('/notes/graph?note=2')
    const deepLinkProps = canvasProps(wrapper)
    expect(deepLinkProps.focusId).toBe(2)
    expect(deepLinkProps.scope).toBe('all')

    const fallback = await mountGraph('/notes/graph?note=999')
    expect(canvasProps(fallback.wrapper).focusId).toBe(1)
    fallback.wrapper.unmount()

    // 重复参数取首个：query 为数组时读取 raw[0]。
    const multi = await mountGraph('/notes/graph?note=2&note=3')
    expect(canvasProps(multi.wrapper).focusId).toBe(2)
    multi.wrapper.unmount()
    wrapper.unmount()
  })

  it('超长标题以完整文本传给画布组件', async () => {
    const long = '这是一篇非常长的笔记标题用来验证图谱节点截断'
    const notes = copyMarkdownNoteFixtures()
    notes[2] = { ...at(notes, 2), title: long }
    notes[0] = { ...at(notes, 0), content_md: `参考 [[${long}]]。` }
    mocks.list.mockResolvedValue(notes)
    const { wrapper } = await mountGraph()

    const titles = canvasProps(wrapper).graph.nodes.map((node) => node.title)
    expect(titles).toContain(long)
    wrapper.unmount()
  })

  it('全局模式下孤立节点按间接关系兜底分类', async () => {
    const notes = copyMarkdownNoteFixtures()
    notes.push({ ...at(notes, 2), id: 4, title: '孤立笔记' })
    mocks.list.mockResolvedValue(notes)
    const { wrapper } = await mountGraph()

    expect(canvasProps(wrapper).graph.nodes).toHaveLength(4)
    const vm = wrapper.vm as unknown as { relationById: ReadonlyMap<number, string> }
    expect(vm.relationById.get(4)).toBe('indirect')
    wrapper.unmount()
  })

  it('自环引用把原图边传给画布组件，焦点关系仍为当前笔记', async () => {
    const notes = copyMarkdownNoteFixtures()
    notes[0] = { ...at(notes, 0), content_md: '参考 [[项目决策记录]]。' }
    mocks.list.mockResolvedValue(notes)
    const { wrapper } = await mountGraph()

    const props = canvasProps(wrapper)
    expect(props.graph.edges).toHaveLength(1)
    expect(props.graph.edges[0]).toMatchObject({ source: 1, target: 1 })
    const vm = wrapper.vm as unknown as { relationById: ReadonlyMap<number, string> }
    expect(vm.relationById.get(1)).toBe('current')
    wrapper.unmount()
  })

  it('已有内容时刷新失败展示内联错误并可重试清除', async () => {
    const { wrapper, store } = await mountGraph()
    expect(wrapper.find('.notes-graph-inline-error').exists()).toBe(false)

    mocks.list.mockRejectedValueOnce(apiError('刷新失败'))
    await expect(store.fetchNotes()).rejects.toMatchObject({ message: '刷新失败' })
    await flushPromises()
    expect(wrapper.find('.notes-graph-inline-error').exists()).toBe(true)
    expect(wrapper.text()).toContain('图谱刷新失败')

    mocks.list.mockResolvedValueOnce(linkedNotes())
    await wrapper.get('.notes-graph-inline-error button').trigger('click')
    await flushPromises()
    expect(wrapper.find('.notes-graph-inline-error').exists()).toBe(false)
    wrapper.unmount()
  })

  it('首次加载失败展示整页错误并可重试恢复', async () => {
    mocks.list.mockRejectedValueOnce(apiError('加载失败'))
    const { wrapper } = await mountGraph()

    expect(wrapper.text()).toContain('无法读取笔记引用关系')
    expect(wrapper.find('.app-error-state').exists()).toBe(true)

    mocks.list.mockResolvedValueOnce(linkedNotes())
    await wrapper.get('.app-error-state button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="notes-graph-canvas"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('返回按钮跳回笔记页', async () => {
    const { wrapper, router } = await mountGraph()

    await wrapper.get('[data-test="notes-graph-back"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.path).toBe('/notes')
    })
    wrapper.unmount()
  })
})
