import type { Folder } from '@/api/folders'
import type { Note, NoteDetail } from '@/api/notes'
import type {
  PluginConfig,
  PluginConfigScope,
  PluginConfigState,
  PluginDefinition,
} from '@/api/plugins'
import type { StickyNote } from '@/api/stickyNotes'

/**
 * 测试夹具只允许被 `tests/` 引用，不得进入 `src/` 运行时链路。
 * 此独特标记用于构建后检查 `dist/`，确认夹具没有泄漏到生产产物。
 */
export const fixtureBuildMarker = 'DAILY_SUITE_TEST_FIXTURE_ONLY_9F3C7A'

export const noteFixtures = [
  { id: 'note-2', title: '第二条便签' },
  { id: 'note-1', title: '第一条便签' },
] as const

export const folderFixtures: Folder[] = [
  {
    id: 1,
    parent_id: null,
    name: '工作',
    position: 0,
    created_at: '2026-11-01T08:00:00Z',
    updated_at: '2026-11-01T08:00:00Z',
  },
  {
    id: 2,
    parent_id: 1,
    name: '项目',
    position: 0,
    created_at: '2026-11-02T08:00:00Z',
    updated_at: '2026-11-02T08:00:00Z',
  },
  {
    id: 3,
    parent_id: null,
    name: '生活',
    position: 1,
    created_at: '2026-11-03T08:00:00Z',
    updated_at: '2026-11-03T08:00:00Z',
  },
]

export const markdownNoteFixtures: Note[] = [
  {
    id: 1,
    folder_id: 2,
    title: '项目决策记录',
    content_md: '# 决策\n\n采用 **Markdown** 保存。',
    content_text: '决策 采用 Markdown 保存。',
    position: 0,
    version: 0,
    created_at: '2026-11-20T08:00:00Z',
    updated_at: '2026-11-29T08:00:00Z',
  },
  {
    id: 2,
    folder_id: 1,
    title: '会议清单',
    content_md: '- 回顾进度\n- 确认下一步',
    content_text: '回顾进度 确认下一步',
    position: 0,
    version: 0,
    created_at: '2026-11-21T08:00:00Z',
    updated_at: '2026-11-28T08:00:00Z',
  },
  {
    id: 3,
    folder_id: null,
    title: '阅读摘记',
    content_md: '> 保持好奇。',
    content_text: '保持好奇。',
    position: 0,
    version: 0,
    created_at: '2026-11-22T08:00:00Z',
    updated_at: '2026-11-27T08:00:00Z',
  },
]

export function copyMarkdownNoteFixtures(): Note[] {
  return markdownNoteFixtures.map((note) => ({ ...note }))
}

export function toNoteDetail(note: Note): NoteDetail {
  return {
    ...note,
    resolved_plugins: { math_katex: false, mermaid: false, html_style: false },
    resolved_styles: [],
  }
}

export const pluginDefinitionFixtures: PluginDefinition[] = [
  {
    id: 1,
    key: 'math_katex',
    name: '数学公式',
    description: '使用 KaTeX 渲染行内与块级公式。',
    default_enabled: false,
    config_schema: null,
  },
  {
    id: 2,
    key: 'mermaid',
    name: 'Mermaid 图表',
    description: '渲染 Mermaid 代码块。',
    default_enabled: true,
    config_schema: null,
  },
  {
    id: 3,
    key: 'html_style',
    name: 'HTML 样式块',
    description: '渲染经过白名单清理的样式容器。',
    default_enabled: false,
    config_schema: null,
  },
]

export function copyPluginDefinitionFixtures(): PluginDefinition[] {
  return pluginDefinitionFixtures.map((definition) => ({ ...definition }))
}

export function pluginConfigFixture(
  pluginKey: string,
  scopeType: PluginConfigScope,
  scopeId: number | null,
  state: PluginConfigState,
): PluginConfig {
  return {
    id: 1,
    plugin_key: pluginKey,
    scope_type: scopeType,
    scope_id: scopeId,
    state,
    created_at: '2026-12-01T08:00:00Z',
    updated_at: '2026-12-03T08:00:00Z',
  }
}

export const tagFixtures = [
  {
    id: 1,
    name: '家庭',
    color: '#C2410C',
    created_at: '2026-11-01T08:00:00Z',
    updated_at: '2026-11-01T08:00:00Z',
  },
  {
    id: 2,
    name: '工作',
    color: '#1867C0',
    created_at: '2026-11-02T08:00:00Z',
    updated_at: '2026-11-02T08:00:00Z',
  },
] as const

/** 便签读取结果里的标签摘要：后端 ``TagSummarySerializer`` 只回 id/name/color。 */
export const tagSummaryFixtures = tagFixtures.map((tag) => ({
  id: tag.id,
  name: tag.name,
  color: tag.color,
}))

export const stickyNoteFixtures: StickyNote[] = [
  {
    id: 1,
    title: '本周采购',
    content: '牛奶、鸡蛋、燕麦',
    color: '#FFF0D9',
    is_pinned: true,
    is_archived: false,
    position: 0,
    tags: [{ id: 1, name: '家庭', color: '#C2410C' }],
    created_at: '2026-11-26T08:00:00Z',
    updated_at: '2026-11-27T08:00:00Z',
  },
  {
    id: 2,
    title: '维修电话',
    content: '工作日 9 点后联系物业',
    color: '#EAF3FF',
    is_pinned: false,
    is_archived: false,
    position: 1,
    tags: [{ id: 2, name: '工作', color: '#1867C0' }],
    created_at: '2026-11-26T09:00:00Z',
    updated_at: '2026-11-28T08:00:00Z',
  },
  {
    id: 3,
    title: '',
    content: '阅读摘记',
    color: '#EAF5EC',
    is_pinned: false,
    is_archived: true,
    position: 2,
    tags: [],
    created_at: '2026-11-25T09:00:00Z',
    updated_at: '2026-11-26T09:00:00Z',
  },
]

/** 返回独立副本，避免不同用例通过嵌套标签数组互相污染。 */
export function copyStickyNoteFixtures(): StickyNote[] {
  return stickyNoteFixtures.map((note) => ({ ...note, tags: note.tags.map((tag) => ({ ...tag })) }))
}
