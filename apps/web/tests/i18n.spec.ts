import { beforeEach, describe, expect, it } from 'vitest'

import { isAppLocale, toVuetifyLocale } from '@/i18n'
import en from '@/i18n/locales/en'
import zhCN from '@/i18n/locales/zh-CN'
beforeEach(() => {
  void allure.epic('基础设施')
  void allure.feature('i18n')
  void allure.layer('unit')
  void allure.severity('normal')
})

describe('i18n locale 映射', () => {
  it('支持应用语言并将未知语言回退到简体中文', () => {
    expect(isAppLocale('zh-CN')).toBe(true)
    expect(isAppLocale('unknown')).toBe(false)
    expect(toVuetifyLocale('en')).toBe('en')
    expect(toVuetifyLocale('unknown')).toBe('zh-Hans')
  })

  it('折叠多选通用文案在中英文中保持键名一致', () => {
    expect(Object.keys(en.common.collapsedChips)).toEqual(Object.keys(zhCN.common.collapsedChips))
    expect(zhCN.common.collapsedChips).toEqual({
      moreSelected: '另有 {count} 个已选',
      separator: '、',
    })
    expect(en.common.collapsedChips).toEqual({
      moreSelected: '{count} more selected',
      separator: ', ',
    })
  })

  it('为中英文提供键名一致的全部颜色名称', () => {
    expect(zhCN.colors).toEqual({
      orange: '橙色',
      blue: '蓝色',
      green: '绿色',
      yellow: '黄色',
      red: '红色',
      purple: '紫色',
      cyan: '青色',
      gray: '灰色',
      warmYellow: '暖黄',
      lightBlue: '浅蓝',
      lightGreen: '浅绿',
      neutralGray: '中性灰',
    })
    expect(en.colors).toEqual({
      orange: 'Orange',
      blue: 'Blue',
      green: 'Green',
      yellow: 'Yellow',
      red: 'Red',
      purple: 'Purple',
      cyan: 'Cyan',
      gray: 'Gray',
      warmYellow: 'Warm yellow',
      lightBlue: 'Light blue',
      lightGreen: 'Light green',
      neutralGray: 'Neutral gray',
    })
    expect(Object.keys(en.colors)).toEqual(Object.keys(zhCN.colors))
  })

  it('增量加载与回到顶部文案在中英文中保持键名一致', () => {
    expect(Object.keys(en.todos.load)).toEqual(Object.keys(zhCN.todos.load))
    expect(zhCN.todos.load.complete).toBe('已加载全部待办')
    expect(en.todos.load.complete).toBe('All to-dos loaded')
    expect(Object.keys(en.stickyNotes.load)).toEqual(Object.keys(zhCN.stickyNotes.load))
    expect(zhCN.stickyNotes.load).toEqual({ more: '加载更多' })
    expect(en.stickyNotes.load).toEqual({ more: 'Load more' })
    expect(zhCN.state.backToTop).toBe('回到顶部')
    expect(en.state.backToTop).toBe('Back to top')
  })

  it('导航与待办页文案在中英文中保持键名一致', () => {
    expect(Object.keys(en.nav)).toEqual(Object.keys(zhCN.nav))
    expect(zhCN.nav.tags).toBe('标签')
    expect(en.nav.tags).toBe('Tags')
    // 待办页头移除后，page 下只保留工具栏仍在使用的新建按钮文案。
    expect(Object.keys(zhCN.todos.page)).toEqual(['new'])
    expect(Object.keys(en.todos.page)).toEqual(['new'])
    expect(zhCN.todos.page.new).toBe('新建待办')
    expect(en.todos.page.new).toBe('New to-do')
    expect(Object.keys(en.home.todos)).toEqual(Object.keys(zhCN.home.todos))
    expect(zhCN.home.todos.more).toBe('另有 {count} 项')
    expect(en.home.todos.more).toBe('{count} more')
  })

  it('便签抽屉与已移除页面文案在中英文中保持同步', () => {
    expect(Object.keys(en.stickyNotes.drawer)).toEqual(Object.keys(zhCN.stickyNotes.drawer))
    expect(zhCN.stickyNotes.drawer).toEqual({
      title: '便签',
      close: '关闭便签抽屉',
      create: '新建便签',
      listLabel: '便签卡片列表',
    })
    expect(en.stickyNotes.drawer.create).toBe('New note')
    expect('page' in zhCN.stickyNotes).toBe(false)
    expect('page' in en.stickyNotes).toBe(false)
    expect('notes' in zhCN.home).toBe(false)
    expect('notes' in en.home).toBe(false)
    // 日历页头移除后，page 下只保留工具栏与空态仍在使用的新建按钮文案。
    expect(Object.keys(zhCN.calendar.page)).toEqual(['new'])
    expect(Object.keys(en.calendar.page)).toEqual(['new'])
    expect(zhCN.calendar.page.new).toBe('新建日程')
    expect(en.calendar.page.new).toBe('New event')
  })

  it('日历待办详情弹层与返回日历文案在中英文中保持键名一致', () => {
    expect(Object.keys(en.calendar.todoDialog)).toEqual(Object.keys(zhCN.calendar.todoDialog))
    expect(zhCN.calendar.todoDialog).toEqual({
      title: '待办详情',
      close: '关闭待办详情',
      complete: '完成',
      restore: '恢复',
      openInTodos: '在待办页打开',
      hint: '日历内仅可完成或恢复待办，改期与编辑请前往待办页。',
    })
    expect(en.calendar.todoDialog).toEqual({
      title: 'To-do details',
      close: 'Close to-do details',
      complete: 'Complete',
      restore: 'Restore',
      openInTodos: 'Open in To-dos',
      hint: 'In the calendar you can only complete or restore a to-do; reschedule and edit it on the To-dos page.',
    })
    expect(zhCN.calendar.editHint.todo).toBe('点击待办打开详情，可完成、恢复或前往待办页编辑。')
    expect(en.calendar.editHint.todo).toBe(
      'Click a to-do to open its details, complete or restore it, or edit it on the To-dos page.',
    )
    expect(zhCN.todos.backToCalendar).toBe('返回日历')
    expect(en.todos.backToCalendar).toBe('Back to calendar')
  })

  it('笔记导航、文件夹、列表和编辑器文案在中英文中保持结构一致', () => {
    function messageShape(value: unknown): unknown {
      if (typeof value !== 'object' || value === null) {
        return typeof value
      }
      return Object.fromEntries(
        Object.entries(value).map(([key, child]) => [key, messageShape(child)]),
      )
    }

    expect(zhCN.nav.notes).toBe('笔记')
    expect(en.nav.notes).toBe('Notebook')
    expect(messageShape(en.notes)).toEqual(messageShape(zhCN.notes))
    expect(zhCN.notes.editor.titleRequired).toBe('请输入笔记标题。')
    expect(zhCN.notes.editor.view).toEqual({
      label: '展示模式',
      edit: '编辑模式',
      preview: '预览模式',
      split: '分屏模式',
      previewLabel: '只读 Markdown 预览',
      diagramError: '图表渲染失败。',
    })
    expect(en.notes.editor.view).toEqual({
      label: 'View mode',
      edit: 'Edit mode',
      preview: 'Preview mode',
      split: 'Split mode',
      previewLabel: 'Read-only Markdown preview',
      diagramError: 'Diagram rendering failed.',
    })
    expect(zhCN.notes.folders.cycleWarning).toContain('子文件夹')
  })

  it('快捷键面板文案中英文键名一致，可见键位统一由规格派生', () => {
    expect(Object.keys(en.shortcuts)).toEqual(Object.keys(zhCN.shortcuts))
    expect(Object.keys(en.shortcuts.groups)).toEqual(Object.keys(zhCN.shortcuts.groups))
    expect(Object.keys(en.shortcuts.actions)).toEqual(Object.keys(zhCN.shortcuts.actions))
    expect(Object.keys(en.shortcuts.scope)).toEqual(Object.keys(zhCN.shortcuts.scope))
    expect(Object.keys(en.shortcuts.platform)).toEqual(Object.keys(zhCN.shortcuts.platform))
    expect(Object.keys(en.shortcuts.empty)).toEqual(Object.keys(zhCN.shortcuts.empty))
    expect(zhCN.shortcuts.subtitle).toBe('当前页面 · {page}')
    expect(en.shortcuts.subtitle).toBe('This page · {page}')
    expect(zhCN.shortcuts.groups.page).toBe('当前页面快捷键')
    expect(en.shortcuts.groups.page).toBe('Shortcuts on this page')
    expect(zhCN.shortcuts.empty.pageTitle).toBe('当前页面没有专属快捷键')
    expect(en.shortcuts.empty.pageTitle).toBe('No shortcuts on this page')

    const quickAddShortcuts = [zhCN.stickyNotes.quickAdd.shortcut, en.stickyNotes.quickAdd.shortcut]
    expect(quickAddShortcuts).toEqual(['{shortcut} 保存', '{shortcut} to save'])
    for (const value of quickAddShortcuts) {
      expect(value).toContain('{shortcut}')
      expect(value).not.toMatch(/Ctrl|⌘|Enter/)
    }

    // 纯键位模板 key 已移除，键位文本只由 SHORTCUTS 规格派生。
    expect('shortcut' in zhCN.globalSearch).toBe(false)
    expect('newNoteShortcut' in zhCN.notes.browser).toBe(false)
    expect('searchShortcut' in zhCN.notes.list).toBe(false)
    expect('shortcutEnter' in zhCN.notes.contextMenu).toBe(false)
    expect('shortcutF2' in zhCN.notes.contextMenu).toBe(false)
    expect('shortcutSpace' in zhCN.notes.contextMenu).toBe(false)
    expect('shortcutCreateNote' in zhCN.notes.contextMenu).toBe(false)
    expect('shortcutSave' in zhCN.notes.editor).toBe(false)
  })

  it('全局搜索分组文案在中英文中保持键名与语义一致', () => {
    // 便签走 memos，Markdown 笔记走 notes，两个键在两种语言里都必须存在且不串味。
    expect(Object.keys(en.globalSearch.groups)).toEqual(Object.keys(zhCN.globalSearch.groups))
    expect(zhCN.globalSearch.groups).toEqual({
      memos: '便签',
      notes: '笔记',
      todos: '待办',
      events: '日程',
    })
    expect(en.globalSearch.groups).toEqual({
      memos: 'Memos',
      notes: 'Notes',
      todos: 'To-dos',
      events: 'Events',
    })
  })

  it('重复任务文案在中英文中保持键名一致', () => {
    expect(Object.keys(en.todos.recurrence)).toEqual(Object.keys(zhCN.todos.recurrence))
    expect(Object.keys(en.todos.recurrence.weekday)).toEqual(
      Object.keys(zhCN.todos.recurrence.weekday),
    )
    expect(zhCN.todos.recurrence.timeHint).toBe('重复任务按时间段重复，日期由频率决定。')
    expect(en.todos.recurrence.timeHint).toBe(
      'Recurring tasks repeat a time range; their dates are determined by frequency.',
    )
    expect(zhCN.todos.recurrence.clear).toBe('清除重复规则')
    expect(en.todos.recurrence.clear).toBe('Clear recurrence')
  })

  it('待办工具栏与收件箱说明在中英文中保持键名和语义一致', () => {
    expect(Object.keys(en.todos.toolbar)).toEqual(Object.keys(zhCN.todos.toolbar))
    expect(Object.keys(en.todos.list)).toEqual(Object.keys(zhCN.todos.list))
    expect(zhCN.todos.toolbar.inbox).toBe('待定')
    expect(zhCN.todos.toolbar.alternative).toBe('支持拖拽排序，也可在编辑面板修改状态与顺序')
    expect(zhCN.todos.list.inbox).toBe('待定')
    expect(zhCN.todos.list.inboxHint).toBe('未设置截止时间的待办')
    expect(en.todos.toolbar.inbox).toBe('Unscheduled')
    expect(en.todos.toolbar.alternative).toBe(
      'Drag to reorder, or use the editor to change status and order',
    )
    expect(en.todos.list.inbox).toBe('Unscheduled')
    expect(en.todos.list.inboxHint).toBe('To-dos without a due date')
  })
})
