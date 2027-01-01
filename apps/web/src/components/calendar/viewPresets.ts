import type { CalendarOptions, PluginDef } from '@fullcalendar/core'
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin from '@fullcalendar/interaction'
import timeGridPlugin from '@fullcalendar/timegrid'

import type { CalendarView } from '@/types/calendar'

/** 时间轴视图共用的时间刻度：周视图与日视图只在视图名上不同。 */
const TIME_GRID_OPTIONS: Partial<CalendarOptions> = {
  allDaySlot: true,
  // 短于半个小时的定时事件也至少占一槽高度，保证标题可读可点。
  eventMinHeight: 24,
  // 24 小时轴必然高于固定网格高度，行高完全交给 CSS 槽高规则，不再自动拉伸。
  expandRows: false,
  nowIndicator: true,
  scrollTime: '08:00:00',
  slotDuration: '00:30:00',
  slotLabelInterval: '01:00',
  slotMaxTime: '24:00:00',
  // 时间轴覆盖整天：凌晨 0–6 时的定时事件此前被截断，既看不到也滚不到。
  slotMinTime: '00:00:00',
}

/** 单个日历视图的查表配置，视图差异全部收敛在这里。 */
export interface CalendarViewPreset {
  /** 该视图使用的 FullCalendar 插件组合。 */
  plugins: PluginDef[]
  /** FullCalendar 视图名。 */
  initialView: string
  /** 渲染面根节点的 data-test，供组件测试与端到端测试定位。 */
  testId: string
  /** 渲染面根节点的视图专属类名。 */
  surfaceClass: string
  /** 仅在窄屏追加的类名，用于压缩该视图的标题密度。 */
  mobileClasses: string[]
  /** 高度随断点切换：移动端更紧凑。 */
  height: { desktop: number | string; mobile: number | string }
  /** 与断点无关的视图专属选项，直接并入 FullCalendar 配置。 */
  grid: Partial<CalendarOptions>
  /** 事件块展示方式随断点变化；null 表示沿用 FullCalendar 默认值。 */
  eventDisplay: { desktop: string; mobile: string } | null
  /** 单格事件数量上限随断点变化；null 表示沿用 FullCalendar 默认值。 */
  dayMaxEvents: { desktop: number; mobile: number } | null
  /** 窄屏下事件块是否压缩为紧凑样式。 */
  compactEvents: boolean
  /** 窄屏下是否允许点击日期新建事项。 */
  mobileDateCreate: boolean
  /** 全天日程拖拽是否只保留目标本地日历日（月视图需要，时间轴保留原时刻）。 */
  allDayDropUsesLocalDate: boolean
}

/** 按视图类型查表的配置入口，供 CalendarSurface 统一渲染。 */
export const VIEW_PRESETS: Record<CalendarView, CalendarViewPreset> = {
  month: {
    plugins: [dayGridPlugin, interactionPlugin],
    initialView: 'dayGridMonth',
    testId: 'calendar-month-view',
    surfaceClass: 'calendar-month-surface',
    mobileClasses: ['calendar-month-surface-mobile'],
    height: { desktop: 760, mobile: 'auto' },
    grid: {
      eventStartEditable: true,
      firstDay: 1,
      fixedWeekCount: true,
    },
    eventDisplay: { desktop: 'block', mobile: 'list-item' },
    dayMaxEvents: { desktop: 4, mobile: 3 },
    compactEvents: true,
    mobileDateCreate: false,
    allDayDropUsesLocalDate: true,
  },
  week: {
    plugins: [timeGridPlugin, interactionPlugin],
    initialView: 'timeGridWeek',
    testId: 'calendar-week-view',
    surfaceClass: 'calendar-time-surface',
    mobileClasses: [],
    height: { desktop: 820, mobile: 640 },
    grid: { ...TIME_GRID_OPTIONS, firstDay: 1 },
    eventDisplay: null,
    dayMaxEvents: null,
    compactEvents: false,
    mobileDateCreate: true,
    allDayDropUsesLocalDate: false,
  },
  day: {
    plugins: [timeGridPlugin, interactionPlugin],
    initialView: 'timeGridDay',
    testId: 'calendar-day-view',
    surfaceClass: 'calendar-time-surface',
    mobileClasses: [],
    height: { desktop: 820, mobile: 640 },
    grid: { ...TIME_GRID_OPTIONS },
    eventDisplay: null,
    dayMaxEvents: null,
    compactEvents: false,
    mobileDateCreate: true,
    allDayDropUsesLocalDate: false,
  },
}
