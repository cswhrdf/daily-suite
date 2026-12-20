import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { VueDraggable } from 'vue-draggable-plus'
import type { DraggableEvent } from 'vue-draggable-plus'

import NotesTreeLevel from '@/components/notes/NotesTreeLevel.vue'
import NotesTreeNoteRow from '@/components/notes/NotesTreeNoteRow.vue'
import { useNotesStore } from '@/stores/notes'
import type { NotesTreeEntry } from '@/utils/notes'

import { copyMarkdownNoteFixtures, folderFixtures } from '../fixtures/entities'
import { at } from '../utils/data'

function fakeDragEvent(partial: {
  from?: HTMLElement
  to?: HTMLElement
  item?: HTMLElement
  oldIndex?: number
  newIndex?: number
}): DraggableEvent {
  return partial as unknown as DraggableEvent
}

beforeEach(() => {
  void allure.epic('笔记')
  void allure.feature('components/NotesTreeLevel')
  void allure.layer('unit')
  void allure.severity('normal')
  setActivePinia(createPinia())
})

afterEach(() => {
  document.body.innerHTML = ''
})

function entries(): NotesTreeEntry[] {
  const notes = copyMarkdownNoteFixtures()
  return [
    {
      key: 'folder-1',
      type: 'folder',
      id: 1,
      folder: { ...at(folderFixtures, 0), children: [] },
      folderEntries: [
        {
          key: 'note-2',
          type: 'note',
          id: 2,
          note: at(notes, 1),
        },
      ],
    },
    { key: 'note-3', type: 'note', id: 3, note: at(notes, 2) },
  ]
}

function mountLevel(
  entriesValue: NotesTreeEntry[] = entries(),
  overrides: Partial<{
    creating: boolean
    folderDraftFocusToken: number
    folderDraftOpen: boolean
    folderDraftParentId: number | null
    folderDraftSaving: boolean
    noteDraftEditing: boolean
    noteDraftFolderId: number | null
    noteDraftInvalid: boolean
    noteDraftTitle: string
  }> = {},
): ReturnType<typeof mount<typeof NotesTreeLevel>> {
  return mount(NotesTreeLevel, {
    attachTo: document.body,
    props: {
      activeNoteId: 2,
      collapsedFolderIds: new Set<number>(),
      creating: false,
      dirty: false,
      disabled: false,
      dragging: false,
      entries: entriesValue,
      parentId: null,
      saving: false,
      selectedFolderId: 1,
      ...overrides,
    },
  })
}

function element(dataset: Record<string, string>, children: HTMLElement[] = []): HTMLElement {
  const value = document.createElement('div')
  Object.assign(value.dataset, dataset)
  for (const child of children) {
    value.append(child)
  }
  return value
}

describe('NotesTreeLevel', () => {
  it('只在当前笔记行显示保存指示，并同步未保存状态', async () => {
    const wrapper = mountLevel()
    const indicator = wrapper.get('[data-test="note-saved-indicator"]')
    expect(indicator.attributes('title')).toBe('已保存')
    expect(indicator.attributes('aria-label')).toBe('已保存')
    expect(
      indicator.element.closest('.notes-tree-note-row')?.querySelector('button')?.textContent,
    ).toBe(at(copyMarkdownNoteFixtures(), 1).title)
    expect(wrapper.findAll('[data-test="note-saved-indicator"]')).toHaveLength(1)

    await wrapper.setProps({ dirty: true })
    expect(indicator.attributes('title')).toBe('有未保存修改')
    expect(indicator.get('.v-icon').classes()).toContain('text-warning')

    await wrapper.setProps({ activeNoteId: 3 })
    expect(wrapper.findAll('[data-test="note-saved-indicator"]')).toHaveLength(1)
    expect(
      wrapper
        .get('[data-test="note-saved-indicator"]')
        .element.closest('.notes-tree-note-row')
        ?.querySelector('button')?.textContent,
    ).toBe(at(copyMarkdownNoteFixtures(), 2).title)

    await wrapper.setProps({ creating: true })
    expect(wrapper.find('[data-test="note-saved-indicator"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('渲染混合树并转发选择、折叠与新建', async () => {
    const wrapper = mountLevel()
    expect(wrapper.find('[data-test="note-select-2"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="note-select-3"]').exists()).toBe(true)
    await wrapper.get('[data-test="folder-select-1"]').trigger('click')
    await wrapper.get('[data-test="note-select-2"]').trigger('click')
    await wrapper.get('[data-test="folder-toggle-1"]').trigger('click')
    await wrapper.get('[data-test="folder-create-child-1"]').trigger('click')
    await wrapper.get('[data-test="folder-create-note-1"]').trigger('click')
    wrapper.findComponent(VueDraggable).vm.$emit('start')
    wrapper.findComponent(VueDraggable).vm.$emit('end', {
      from: element({ parentId: '' }),
      to: element({ parentId: '' }),
      item: element({}),
    })
    const reordered = [...entries()].reverse()
    wrapper.findComponent(VueDraggable).vm.$emit('update:modelValue', reordered)
    await flushPromises()
    expect(wrapper.findComponent(VueDraggable).props('modelValue')).toEqual(reordered)
    expect(wrapper.emitted('drag-start')).toHaveLength(1)
    expect(wrapper.emitted('drag-end')).toBeUndefined()
    expect(wrapper.emitted('select-folder')).toEqual([[1]])
    expect(wrapper.emitted('select-note')).toEqual([[2]])
    // 单击文件夹名会同时选中并切换折叠，因此 toggle 由文件夹名单击与箭头单击各触发一次。
    expect(wrapper.emitted('toggle-folder')).toEqual([[1], [1]])
    expect(wrapper.emitted('create-folder')).toEqual([[1]])
    expect(wrapper.emitted('create-note')).toEqual([[1]])
    wrapper.unmount()
  })

  it('仅在目标文件夹层级渲染草稿行，并向上转发提交与取消', async () => {
    const wrapper = mountLevel(entries(), { folderDraftOpen: true, folderDraftParentId: 1 })
    expect(wrapper.findAll('[data-test="folder-draft-row"]')).toHaveLength(1)
    expect(
      wrapper
        .get('[data-test="folder-draft-row"]')
        .element.parentElement?.getAttribute('data-node-id'),
    ).toBe('1')
    expect(wrapper.get('[data-test="folder-draft-row"]').classes()).toContain(
      'notes-tree-folder-draft-indented',
    )

    const input = wrapper.get('[data-test="folder-draft-title"]')
    await input.setValue('  子目录  ')
    await input.trigger('keydown.enter')
    expect(wrapper.emitted('folder-draft-commit')).toEqual([[1, '子目录']])

    await input.trigger('keydown.esc')
    expect(wrapper.emitted('folder-draft-cancel')).toHaveLength(1)

    // 关闭草稿开关后，即使父级仍然匹配也不再渲染草稿行。
    await wrapper.setProps({ folderDraftOpen: false })
    expect(wrapper.find('[data-test="folder-draft-row"]').exists()).toBe(false)
    await wrapper.setProps({ folderDraftOpen: true, folderDraftParentId: 3 })
    expect(wrapper.find('[data-test="folder-draft-row"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('根级新建文件夹同样渲染无缩进草稿行，并按根级父级提交', async () => {
    const wrapper = mountLevel(entries(), { folderDraftOpen: true, folderDraftParentId: null })
    const rows = wrapper.findAll('[data-test="folder-draft-row"]')
    expect(rows).toHaveLength(1)
    const row = at(rows, 0)
    expect(row.classes()).not.toContain('notes-tree-folder-draft-indented')

    const input = wrapper.get('[data-test="folder-draft-title"]')
    await input.setValue('  根目录  ')
    await input.trigger('keydown.enter')
    expect(wrapper.emitted('folder-draft-commit')).toEqual([[null, '根目录']])
    wrapper.unmount()
  })

  it('仅在目标文件夹层级条目之后渲染笔记草稿行，并转发编辑事件', async () => {
    const wrapper = mountLevel(entries(), {
      creating: true,
      noteDraftFolderId: 1,
      noteDraftEditing: true,
      noteDraftTitle: '未命名',
    })
    expect(wrapper.findAll('[data-test="note-draft-row"]')).toHaveLength(1)
    const row = wrapper.get('[data-test="note-draft-row"]')
    expect(row.element.parentElement?.getAttribute('data-node-id')).toBe('1')
    expect(row.classes()).toContain('notes-tree-note-draft-indented')
    // 草稿行必须先补拖拽柄占位：正式笔记行首是 18px 拖拽柄，缺了它草稿图标与标题
    // 会整体左移 22px，看起来像落在父文件夹层级。
    expect(row.element.firstElementChild?.className).toBe('notes-tree-draft-handle-spacer')
    expect(row.element.children[1]?.className).toBe('notes-tree-toggle-spacer')
    expect(row.element.previousElementSibling?.getAttribute('data-test')).toBe(
      'notes-tree-folder-1',
    )

    const input = wrapper.get('[data-test="note-draft-title"]')
    await input.setValue('  草稿笔记  ')
    expect(wrapper.emitted('note-draft-input')).toBeTruthy()
    await input.trigger('keydown.enter')
    expect(wrapper.emitted('note-draft-commit')).toEqual([['草稿笔记']])
    await input.trigger('keydown.esc')
    expect(wrapper.emitted('note-draft-cancel')).toHaveLength(1)

    await wrapper.setProps({ noteDraftEditing: false })
    const select = wrapper.get('[data-test="note-draft-select"]')
    expect(select.text()).toContain('未命名')
    await select.trigger('click')
    await select.trigger('dblclick')
    expect(wrapper.emitted('note-draft-edit')).toHaveLength(2)
    wrapper.unmount()
  })

  it('根草稿提交失败后焦点令牌推进时重新聚焦草稿输入框', async () => {
    const wrapper = mountLevel(entries(), { folderDraftOpen: true, folderDraftParentId: null })
    const input = wrapper.get('[data-test="folder-draft-title"]')
    ;(input.element as HTMLInputElement).blur()
    expect(document.activeElement).not.toBe(input.element)

    await wrapper.setProps({ folderDraftFocusToken: 1 })
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('[data-test="folder-draft-title"]').element)
    wrapper.unmount()
  })

  it('嵌套层级中的笔记行转发移动与重命名保存事件', async () => {
    const wrapper = mountLevel()
    const note = at(copyMarkdownNoteFixtures(), 1)
    const row = at(wrapper.findAllComponents(NotesTreeNoteRow), 0)
    row.vm.$emit('move-note-to', { id: note.id, parentId: null })
    row.vm.$emit('rename-saved', note)
    await flushPromises()

    expect(wrapper.emitted('move-note-to')).toEqual([[{ id: note.id, parentId: null }]])
    expect(wrapper.emitted('note-renamed')).toEqual([[note]])
    wrapper.unmount()
  })

  it('根目录新建在根层级条目之后渲染草稿行，目标不匹配或未新建时不渲染', () => {
    const root = mountLevel(entries(), { creating: true, noteDraftFolderId: null })
    expect(root.findAll('[data-test="note-draft-row"]')).toHaveLength(1)
    expect(root.get('[data-test="note-draft-row"]').classes()).not.toContain(
      'notes-tree-note-draft-indented',
    )
    const rootRow = root.get('[data-test="note-draft-row"]')
    expect(rootRow.element.firstElementChild?.className).toBe('notes-tree-draft-handle-spacer')
    expect(
      root
        .get('[data-test="note-draft-row"]')
        .element.previousElementSibling?.getAttribute('data-test'),
    ).toBe('notes-tree-root')
    root.unmount()

    const mismatch = mountLevel(entries(), { creating: true, noteDraftFolderId: 2 })
    expect(mismatch.find('[data-test="note-draft-row"]').exists()).toBe(false)
    mismatch.unmount()

    const idle = mountLevel(entries(), { creating: false, noteDraftFolderId: null })
    expect(idle.find('[data-test="note-draft-row"]').exists()).toBe(false)
    idle.unmount()
  })

  it('根级空列表且存在根级草稿时不渲染空拖放区，避免把草稿行顶到底部', () => {
    const noteDraft = mountLevel([], { creating: true, noteDraftFolderId: null })
    expect(noteDraft.find('[data-test="notes-tree-root"]').exists()).toBe(false)
    expect(noteDraft.find('[data-test="note-draft-row"]').exists()).toBe(true)
    noteDraft.unmount()

    const folderDraft = mountLevel([], { folderDraftOpen: true, folderDraftParentId: null })
    expect(folderDraft.find('[data-test="notes-tree-root"]').exists()).toBe(false)
    expect(folderDraft.find('[data-test="folder-draft-row"]').exists()).toBe(true)
    folderDraft.unmount()
  })

  it('嵌套层向根节点转发全部树操作', () => {
    const wrapper = mountLevel()
    const levels = wrapper.findAllComponents(NotesTreeLevel)
    const nested = at(levels, levels.length - 1)
    const folder = at(folderFixtures, 1)
    const note = at(copyMarkdownNoteFixtures(), 1)
    const move = { type: 'note' as const, id: 2, parentId: 1, orderedIds: [2] }
    nested.vm.$emit('backlinks-note', note)
    nested.vm.$emit('create-folder', 2)
    nested.vm.$emit('create-note', 2)
    nested.vm.$emit('delete-folder', folder)
    nested.vm.$emit('delete-note', note)
    nested.vm.$emit('drag-end')
    nested.vm.$emit('drag-start')
    nested.vm.$emit('duplicate-note', note)
    nested.vm.$emit('export-folder', folder)
    nested.vm.$emit('export-note', note)
    nested.vm.$emit('folder-draft-cancel')
    nested.vm.$emit('graph-note', note)
    nested.vm.$emit('folder-draft-commit', 2, '子目录')
    nested.vm.$emit('move', move)
    nested.vm.$emit('move-folder-to', { id: 2, parentId: null })
    nested.vm.$emit('move-note-to', { id: 2, parentId: null })
    nested.vm.$emit('note-draft-cancel')
    nested.vm.$emit('note-draft-commit', '草稿')
    nested.vm.$emit('note-draft-edit')
    nested.vm.$emit('note-draft-input')
    nested.vm.$emit('note-renamed', note)
    nested.vm.$emit('plugins-folder', folder)
    nested.vm.$emit('plugins-note', note)
    nested.vm.$emit('select-folder', 2)
    nested.vm.$emit('select-note', 2)
    nested.vm.$emit('toggle-folder', 2)
    expect(wrapper.emitted('backlinks-note')).toEqual([[note]])
    expect(wrapper.emitted('create-folder')).toEqual([[2]])
    expect(wrapper.emitted('create-note')).toEqual([[2]])
    expect(wrapper.emitted('delete-folder')).toEqual([[folder]])
    expect(wrapper.emitted('delete-note')).toEqual([[note]])
    expect(wrapper.emitted('drag-end')).toHaveLength(1)
    expect(wrapper.emitted('drag-start')).toHaveLength(1)
    expect(wrapper.emitted('duplicate-note')).toEqual([[note]])
    expect(wrapper.emitted('export-folder')).toEqual([[folder]])
    expect(wrapper.emitted('export-note')).toEqual([[note]])
    expect(wrapper.emitted('folder-draft-cancel')).toHaveLength(1)
    expect(wrapper.emitted('graph-note')).toEqual([[note]])
    expect(wrapper.emitted('folder-draft-commit')).toEqual([[2, '子目录']])
    expect(wrapper.emitted('move')).toEqual([[move]])
    expect(wrapper.emitted('move-folder-to')).toEqual([[{ id: 2, parentId: null }]])
    expect(wrapper.emitted('move-note-to')).toEqual([[{ id: 2, parentId: null }]])
    expect(wrapper.emitted('note-draft-cancel')).toHaveLength(1)
    expect(wrapper.emitted('note-draft-commit')).toEqual([['草稿']])
    expect(wrapper.emitted('note-draft-edit')).toHaveLength(1)
    expect(wrapper.emitted('note-draft-input')).toHaveLength(1)
    expect(wrapper.emitted('note-renamed')).toEqual([[note]])
    expect(wrapper.emitted('plugins-folder')).toEqual([[folder]])
    expect(wrapper.emitted('plugins-note')).toEqual([[note]])
    expect(wrapper.emitted('select-folder')).toEqual([[2]])
    expect(wrapper.emitted('select-note')).toEqual([[2]])
    expect(wrapper.emitted('toggle-folder')).toEqual([[2]])
    wrapper.unmount()
  })

  it('折叠状态、搜索禁用与拖拽中自动展开均有对应表现', async () => {
    const wrapper = mountLevel()
    await wrapper.setProps({ collapsedFolderIds: new Set([1]) })
    expect(wrapper.find('[data-test="notes-tree-folder-1"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="folder-toggle-1"]').attributes('aria-expanded')).toBe('false')
    await wrapper.setProps({ dragging: true })
    expect(wrapper.find('[data-test="notes-tree-folder-1"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="folder-toggle-1"]').attributes('aria-label')).toContain('折叠')
    await wrapper.setProps({ entries: [{ ...at(entries(), 1) }] })
    expect(wrapper.find('[data-test="folder-select-1"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('行内保留拖拽柄与选中态标记，供悬停显现与左侧指示条使用', () => {
    const wrapper = mountLevel()
    for (const testId of ['folder-drag-1', 'note-drag-2', 'note-drag-3']) {
      expect(
        wrapper.get(`[data-test="${testId}"]`).element.closest('.notes-tree-row'),
      ).not.toBeNull()
    }
    const rowClass = (testId: string): string =>
      wrapper.get(`[data-test="${testId}"]`).element.closest('.notes-tree-row')?.className ?? ''
    expect(rowClass('folder-select-1')).toContain('notes-tree-row-selected')
    expect(rowClass('note-select-2')).toContain('notes-tree-row-selected')
    expect(rowClass('note-select-3')).not.toContain('notes-tree-row-selected')
    wrapper.unmount()
  })

  it('识别根目录与数字父级，拒绝无效目标及文件夹自身后代', () => {
    const store = useNotesStore()
    store.folders = folderFixtures.map((folder) => ({ ...folder }))
    const wrapper = mountLevel()
    const root = element({ parentId: '' })
    const child = element({ parentId: '2' })
    const note = element({ nodeType: 'note', nodeId: '3' })
    const folder = element({ nodeType: 'folder', nodeId: '1' })

    expect(wrapper.vm.targetParent(root)).toBeNull()
    expect(wrapper.vm.targetParent(child)).toBe(2)
    expect(wrapper.vm.targetParent(element({}))).toBeUndefined()
    expect(wrapper.vm.targetParent(element({ parentId: 'invalid' }))).toBeUndefined()
    expect(wrapper.vm.targetParent(element({ parentId: '0' }))).toBeUndefined()
    expect(wrapper.vm.canMove({ dragged: note, to: root })).toBe(true)
    expect(wrapper.vm.canMove({ dragged: folder, to: child })).toBe(false)
    expect(wrapper.vm.canMove({ dragged: folder, to: root })).toBe(true)
    expect(
      wrapper.vm.canMove({ dragged: element({ nodeType: 'folder', nodeId: 'bad' }), to: root }),
    ).toBe(false)
    expect(wrapper.vm.canMove({ dragged: folder, to: element({}) })).toBe(false)
    wrapper.unmount()
  })

  it('从目标容器读取对应类型顺序并忽略无变化及无效拖放', async () => {
    const wrapper = mountLevel()
    const dragged = element({ nodeType: 'note', nodeId: '3' })
    const folder = element({ nodeType: 'folder', nodeId: '1' })
    const validNote = element({ nodeType: 'note', nodeId: '2' })
    const invalidNote = element({ nodeType: 'note', nodeId: 'bad' })
    const target = element({ parentId: '1' }, [folder, dragged, validNote, invalidNote])

    await wrapper.vm.finishMove(
      fakeDragEvent({
        from: target,
        to: target,
        item: dragged,
        oldIndex: 1,
        newIndex: 1,
      }),
    )
    expect(wrapper.emitted('move')).toBeUndefined()
    await wrapper.vm.finishMove(
      fakeDragEvent({
        from: target,
        to: target,
        item: dragged,
        oldIndex: 0,
        newIndex: 1,
      }),
    )
    expect(wrapper.emitted('move')?.[0]).toEqual([
      { type: 'note', id: 3, parentId: 1, orderedIds: [3, 2] },
    ])

    await wrapper.vm.finishMove(
      fakeDragEvent({
        from: element({ parentId: '' }),
        to: target,
        item: folder,
      }),
    )
    expect(wrapper.emitted('move')?.[1]).toEqual([
      { type: 'folder', id: 1, parentId: 1, orderedIds: [1] },
    ])
    expect(wrapper.emitted('drag-end')).toHaveLength(2)
    wrapper.unmount()
  })

  it('等待目标列表重渲染后再收集跨文件夹顺序', async () => {
    const wrapper = mountLevel()
    const source = element({ parentId: '' })
    const dragged = element({ nodeType: 'note', nodeId: '3' })
    const target = element({ parentId: '1' }, [element({ nodeType: 'note', nodeId: '2' })])

    const pending = wrapper.vm.finishMove(
      fakeDragEvent({ from: source, to: target, item: dragged, oldIndex: 0, newIndex: 1 }),
    ) as Promise<void>
    expect(wrapper.emitted('move')).toBeUndefined()
    target.append(dragged)
    await pending

    expect(wrapper.emitted('move')).toEqual([
      [{ type: 'note', id: 3, parentId: 1, orderedIds: [2, 3] }],
    ])
    wrapper.unmount()
  })

  it('无效类型、主键、父级或不包含拖动项时不提交移动', async () => {
    const wrapper = mountLevel()
    const source = element({ parentId: '' })
    const target = element({ parentId: '1' })
    const cases = [
      element({ nodeType: 'unknown', nodeId: '1' }),
      element({ nodeType: 'note', nodeId: 'bad' }),
    ]
    for (const item of cases) {
      await wrapper.vm.finishMove(fakeDragEvent({ from: source, to: target, item }))
    }
    await wrapper.vm.finishMove(
      fakeDragEvent({
        from: source,
        to: element({}),
        item: element({ nodeType: 'note', nodeId: '3' }),
      }),
    )
    await wrapper.vm.finishMove(
      fakeDragEvent({
        from: source,
        to: target,
        item: element({ nodeType: 'note', nodeId: '3' }),
      }),
    )
    expect(wrapper.emitted('move')).toBeUndefined()
    expect(wrapper.emitted('drag-end')).toBeUndefined()
    wrapper.unmount()
  })
})
