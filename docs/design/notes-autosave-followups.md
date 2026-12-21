# 笔记正文自动保存 · 补充设计规范（follow-ups）

> 本文是 [`notes-autosave-interaction.md`](./notes-autosave-interaction.md)（下称「基线」）的补充与修订，覆盖主体落地后遗留的 6 个设计决策。每项只给**唯一结论**。
> 约束：只用 `rgb(var(--v-theme-*))` 与 `--v-style-*` token，不新增 hex / 圆角档 / 依赖 / 后端字段；卡片与对话框 `rounded="lg"`、移动端全屏 `'0'`；颜色与圆角唯一来源见 [`theme-styles.md`](./theme-styles.md)。
> 现状事实（实施时以此为准，勿改语义）：`NoteDraft.updatedAt` 为毫秒时间戳；`resolveDraftRestore` 在服务端版本高于草稿 `baseVersion` 时返回 `kind: 'conflict'`；`NotesView` 用 `recoveryConflictVersion` 记录该情形，`restoreRecoveryDraft()` 恢复后调用 `autosave.reportConflict()`，顶栏进入 `conflict` 且冲突对话框自动打开一次；`AUTOSAVE_JUST_SAVED_MS = 1500`。

## 0. 结论速览

| # | 议题 | 结论 |
| --- | --- | --- |
| 1 | 过期草稿 | **要提示**：新增 `recovery.conflictHint` 行；过期态主按钮改为 `recovery.restoreWithConflict`（恢复并查看冲突）；恢复后直接进冲突框，中间不插第二个确认框 |
| 2 | `recovery.savedAt` | **展示**：绝对时间，复用 `@/utils/format` 的 `formatDateTime`，key 原文案不变、正式启用 |
| 3 | 「忽略」与右上 × | 「忽略」改为**「丢弃草稿」**（`color="error"`）；**删除右上 ×**（含 `recovery.close` key 与 `note-draft-recovery-close`） |
| 4 | 离开框 busy 态 | **补可见文案**：新增 `leave.saving` 行（`role="status"`），放在 `v-card-text` 内说明之后、错误提示之前，不影响 `v-card-actions` |
| 5 | 横幅容器形态 | **维持现有自定义 token 容器**，不换 `v-alert`；字号/间距保持现状，不引入 `text-caption` / `text-body-2` |
| 6 | `justSaved` 反馈 | 保持 1500ms、**不加任何动效**；必须输出 `data-just-saved`；保留 `notes-editor-save-status-just-saved` 类名；窄屏保留对勾图标 |

---

## 1. 草稿基于旧版本（过期草稿）

**结论**：横幅在过期态必须给出「草稿已过期」文字提示，主按钮文案改为「恢复并查看冲突」；恢复后立即进入既有冲突对话框。

**理由**：现状过期草稿与普通草稿外观完全一致，用户点「恢复正文」后会突然弹出冲突框，缺少预期铺垫。

### 1.1 组件入参

`NoteDraftRecoveryBanner.vue` 新增两个 props（其余保持不变）：

```ts
withDefaults(defineProps<{ stale?: boolean; savedAt?: number | null }>(), {
  stale: false,
  savedAt: null,
})
```

`NotesView.vue` 传入 `:stale="recoveryConflictVersion !== null"` 与 `:saved-at="recoveryDraft?.updatedAt ?? null"`（横幅仅在 `recoveryDraft !== null` 时渲染）。

### 1.2 文案（zh-CN / en 同步）

| key | zh-CN | en | 说明 |
| --- | --- | --- | --- |
| `notes.editor.autosave.recovery.conflictHint` | 草稿基于旧版本，服务器上的这篇笔记之后已被更新；恢复后需要选择保留哪一版。 | This draft is based on an older version and the note has changed on the server since then. After restoring, you will choose which version to keep. | 新增，仅 `stale` 为真时渲染 |
| `notes.editor.autosave.recovery.restoreWithConflict` | 恢复并查看冲突 | Restore and review conflict | 新增，仅 `stale` 为真时作为主按钮文案 |
| `notes.editor.autosave.recovery.restore` | 恢复正文（不变） | Restore content（不变） | 非过期态主按钮 |
| `notes.editor.autosave.recovery.title` / `description` | 不变 | 不变 | 过期态**不改标题**，避免两套标题造成理解负担 |

### 1.3 结构与样式

- 提示行位于保存时间行之后、操作区之前：`<p v-if="stale" class="note-draft-recovery-stale">`，不单独设 `role`（根元素已是 `role="status"` + `aria-live="polite"`）。
- 样式：`margin: 0; font-size: 12px; font-weight: 500; color: rgb(var(--v-theme-warning));`（过期是提醒而非错误，不用 `error`；不新增图标，过期信息由文字承载）。
- 主按钮 `data-test` **两种态都用 `note-draft-recovery-restore`**（不新增 test id，避免测试分叉）；仅文案随 `stale` 切换。

### 1.4 恢复后的衔接

1. 点击「恢复并查看冲突」→ 横幅在同一 tick 卸载，草稿正文回填编辑器，`autosave.reportConflict(serverVersion)` 使顶栏 `data-state="conflict"`。
2. 冲突对话框按基线 §2.3「首次进入 `conflict` 自动打开一次」立即打开；**不插入第二个确认框**、不新增「草稿冲突」标题变体，沿用 `conflict.title / message / hint`。
3. 自动保存在 `conflict` 态暂停；用户选「稍后处理」后横幅已卸载、不再重复提示，可从顶栏 `note-save-conflict-open` 重开。
4. 焦点：横幅按钮随横幅卸载被移除，焦点须由冲突对话框接管（桌面落「稍后处理」、窄屏落「保留我的版本」）；若卸载与打开不同步，必须在对话框打开后显式 `focus()` 其默认按钮，禁止焦点回落 `document.body`。

---

## 2. `recovery.savedAt` 展示

**结论**：展示本地草稿保存时间，用**绝对时间**，复用现有 `formatDateTime`；`recovery.savedAt` key 原文案保留并正式启用（不删除）。

**理由**：`updatedAt` 已在 `NoteDraft` 中，零新增依赖；「上次会话」的语境下绝对时间比「3 天前」更可核对，且相对时间需要定时器刷新与复数文案。

### 2.1 实现要点

- 组件内计算（`formatDateTime` 签名是 `string`，`updatedAt` 是毫秒数字，需包一层）：

```ts
import { formatDateTime } from '@/utils/format'

const savedAtText = computed(() =>
  props.savedAt !== null && Number.isFinite(props.savedAt)
    ? t('notes.editor.autosave.recovery.savedAt', {
        time: formatDateTime(new Date(props.savedAt).toISOString()),
      })
    : null,
)
```

- `savedAtText === null` 时**不渲染该行**（不显示占位、不出现 `Invalid Date`）。
- 行结构：`<p v-if="savedAtText !== null" class="note-draft-recovery-saved-at">{{ savedAtText }}</p>`，样式 `margin: 0; font-size: 12px; color: rgb(var(--v-theme-on-surface-variant));`。
- 时间格式：`formatDateTime` 走 `toLocaleString()`（浏览器区域设置），与共享笔记列表/详情既有做法一致，**不新增 locale 参数、不新增工具函数**。
- 文案：zh-CN `本地草稿保存于 {time}`；en `Draft saved at {time}`（与现有一致，仅从「已定义未使用」变为「必须使用」）。

---

## 3. 「忽略」措辞与右上 × 关闭按钮

**结论**：次按钮文案由「忽略」改为**「丢弃草稿」**并改为 `color="error"`；**删除右上角 × 关闭按钮**，两个同义且不可撤销的入口并存不可接受。

**理由**：点击即永久删除本地草稿，「忽略」暗示「稍后再说」与实际语义不符；横幅非模态、不遮挡正文，用户可直接继续编辑或切走，无需「关闭」入口，双入口只会增加误删与读屏重复。

### 3.1 文案与 key

| 变更 | zh-CN | en |
| --- | --- | --- |
| 新增 `notes.editor.autosave.recovery.discard` | 丢弃草稿 | Discard draft |
| 删除 `notes.editor.autosave.recovery.ignore` | — | — |
| 删除 `notes.editor.autosave.recovery.close`（原 × 的 `aria-label`） | — | — |

### 3.2 按钮规格

- 丢弃：`v-btn size="small" variant="text" color="error"`，`data-test="note-draft-recovery-discard"`（由 `note-draft-recovery-ignore` 改名，一次改到位，避免遗留 `ignore` 命名与删除语义不符）。
- 恢复：`v-btn size="small" variant="flat" color="primary"`，`data-test="note-draft-recovery-restore"`（不变）。
- **aria-label 结论**：删除 × 后不再需要关闭类 `aria-label`；「丢弃草稿」按钮**不设 `aria-label`**，可见文案即完整动作（若必须补充，`aria-label` 必须包含可见文案的连续子串，如 `丢弃草稿并关闭提示` / `Discard draft and close this notice`，以满足 WCAG 2.5.3）。
- 焦点顺序：恢复 → 丢弃（DOM 顺序即焦点顺序）。

### 3.3 横幅生命周期（删除 × 后的必要补充）

- 横幅**不提供「稍后处理」入口**：不点按钮直接继续编辑时，横幅保留。
- 当自动保存成功且草稿 `content_md` 与已保存正文一致时（沿用 `checkDraftRecovery` 既有的「内容一致即清理」判定），必须清理本地草稿并卸载横幅，禁止出现「顶栏已保存但横幅仍提示未保存」的矛盾态。
- 切换笔记 / 新建（`selectNote` / `startCreate`）维持现有清理逻辑。

---

## 4. 离开对话框 busy 态

**结论**：补一条可见的「正在保存…」文案行，带 `role="status"`；放在 `v-card-text` 内、说明段落之后、错误提示之前。

**理由**：按钮 `loading` 只有视觉反馈，而 `persistent` + 其余按钮 `disabled` 期间用户需要文本确认「正在发生什么」，`aria-busy` 不会自动播报。

### 4.1 文案与结构

| key | zh-CN | en |
| --- | --- | --- |
| 新增 `notes.editor.autosave.leave.saving` | 正在保存… | Saving… |

```html
<v-card-text>
  <p class="note-leave-message">…</p>
  <p
    v-if="busy"
    class="note-leave-busy"
    data-test="note-leave-busy"
    role="status"
    aria-live="polite"
  >
    {{ t('notes.editor.autosave.leave.saving') }}
  </p>
  <v-alert v-if="errorMessage !== '' && !busy" … />
</v-card-text>
```

- busy 时**不渲染错误提示**（`errorMessage !== '' && !busy`），避免「正在保存」与「保存失败」同屏矛盾。
- 样式：`margin-block-start: var(--v-style-spacing-2); font-size: 12px; color: rgb(var(--v-theme-on-surface-variant));`（不新增色/圆角；错误提示维持 `--v-style-spacing-3` 上间距）。
- 保留 `v-card` 上已有的 `:aria-busy="busy"`、按钮 `loading` / `disabled`、`:persistent="busy"`。

### 4.2 布局影响

- **不影响** `v-card-actions`：文案在 `v-card-text` 流内，三个按钮不位移、不改宽度；`max-width="440"` 不变，单行文案无需 `scrollable`。
- 仅 `v-card-text` 高度增加一行（12px 字号 + 8px 上间距），窄屏 fullscreen 同样适用；禁止用 `position: absolute` 或放进 `v-card-actions` 实现。

---

## 5. 恢复横幅容器形态

**结论**：**维持现有自定义 token 容器** `div.note-draft-recovery-banner`，不换 `v-alert`；字号与间距保持现状，不引入 `text-caption` / `text-body-2`。

**理由**：现有容器已满足 `role="status"` + `aria-live="polite"`、token 纯度与正文同宽对齐；改 `v-alert` 必须额外覆盖其根元素默认 `role="alert"`（fallthrough attr `role="status"`）、默认内边距、prepend 图标尺寸与 `v-alert__close` 行为，收益仅是「组件一致性」，成本大于收益；而 Vuetify 4 typography 工具类自带的 line-height / letter-spacing 会与现有 12px 描述行冲突。

### 5.1 最终结构

```html
<div
  aria-live="polite"
  class="note-draft-recovery-banner"
  data-test="note-draft-recovery-banner"
  role="status"
>
  <v-icon aria-hidden="true" class="note-draft-recovery-icon" color="info" icon="mdi-content-restore" />
  <div class="note-draft-recovery-content">
    <p class="note-draft-recovery-title">…</p>
    <p class="note-draft-recovery-description">…</p>
    <p v-if="savedAtText !== null" class="note-draft-recovery-saved-at">…</p>
    <p v-if="stale" class="note-draft-recovery-stale">…</p>
    <div class="note-draft-recovery-actions">
      <v-btn color="primary" data-test="note-draft-recovery-restore" size="small" variant="flat">…</v-btn>
      <v-btn color="error" data-test="note-draft-recovery-discard" size="small" variant="text">…</v-btn>
    </div>
  </div>
</div>
```

### 5.2 最终样式要点

- 容器：保留 `display: flex; gap: var(--v-style-spacing-3); align-items: flex-start; padding: var(--v-style-spacing-3); color: rgb(var(--v-theme-on-surface)); background: color-mix(in srgb, rgb(var(--v-theme-info)) 10%, rgb(var(--v-theme-surface))); border: var(--v-style-border-subtle); border-radius: var(--v-style-radius-lg);`。
- 删除 × 后：去掉 `padding-inline-end: 44px`（恢复四边对称内边距）、去掉 `position: relative`、删除 `.note-draft-recovery-banner > :deep(.v-btn:last-child)` 绝对定位规则。
- 字号保持：标题 `14px / 500`、描述与新增两行 `12px`；段间距 `gap: var(--v-style-spacing-2)`；操作区 `flex-wrap: wrap` + `gap: var(--v-style-spacing-2)`（窄屏按钮换行到文案下方，不强制全宽）。
- 图标保持 `mdi-content-restore`（过期态**不换图标**，避免与「恢复」动作语义冲突），`flex-shrink: 0; margin-block-start: 2px` 不变。
- 位置与宽度不变：仍由 `.notes-document-recovery` 包裹，桌面与正文同宽，窄屏 `width: calc(100% - 32px)`。

---

## 6. 保存成功 `justSaved` 反馈

**结论**：保持 1500ms、**不加任何动效**；必须输出 `data-just-saved`；保留现有 `notes-editor-save-status-just-saved` 类名；窄屏保留对勾图标。

**理由**：顶栏是高频操作区，图标替换本身已足够传达「刚保存成功」，淡入/缩放只会引入抖动与额外的 `prefers-reduced-motion` 分支。

### 6.1 时长与动效

- 时长保持 `AUTOSAVE_JUST_SAVED_MS = 1500`，不改。
- **不加**淡入、缩放、过渡或颜色闪烁：`justSaved` 期间仅把 6px 圆点静态替换为 14px `mdi-check-circle-outline`（图标容器固定 14px 宽，切换不位移）。
- `prefers-reduced-motion` **无需新增规则**：图标替换是状态而非动效，reduce 下照常发生；唯一动画仍是 `saving` 旋转（已有 reduce 关闭规则）。
- `justSaved` 期间**不得改动文案**（仍是 `status.saved`），避免 `aria-live="polite"` 重复播报同一句；图标 `aria-hidden="true"` 保持。

### 6.2 属性与类名

- 根 `span.notes-editor-save-status` 新增 `:data-just-saved="justSaved ? 'true' : undefined"`（仅真时渲染属性，不输出 `"false"` 字符串以免误判）。
- 类名 `notes-editor-save-status-just-saved` **保留、不重命名**（现有单测断言依赖它），与 `data-just-saved` 并存：`data-just-saved` 供断言，`-just-saved` 类供样式钩子。

### 6.3 窄屏（`width < 600px`）

- `saved` 文案已 sr-only，此时 `mdi-check-circle-outline` 是唯一的保存成功信号：**保留该图标**，不隐藏、不降级回圆点。
- 根元素**不加 `title`**：窄屏无悬停、读屏已可读、避免与 `aria-live` 重复。

---

## 7. 对 `docs/design/notes-autosave-interaction.md` 的修订点

| # | 基线位置 | 原文 → 改为 |
| --- | --- | --- |
| 1 | §4.2 样式 | 「外层 `v-alert`（或等价容器）…推荐 `v-alert` 以复用现有组件行为」→ **维持自定义 token 容器 `div.note-draft-recovery-banner`，不换 `v-alert`** |
| 2 | §4.2 无障碍 | 「若用 `v-alert` 需覆盖其默认 `role="alert"`」→ 维持自定义容器，根元素 `role="status"` + `aria-live="polite"` 不变；新增的保存时间行与过期提示行**不单独设 `role`** |
| 3 | §4.2 动作与关闭 | 「**忽略**：`v-btn size="small" variant="text"`，`data-test="note-draft-recovery-ignore"`」→ **「丢弃草稿」：`variant="text"` + `color="error"`，`data-test="note-draft-recovery-discard"`；key 由 `recovery.ignore` 改为 `recovery.discard`** |
| 4 | §4.2 动作与关闭 | 「**关闭（右上 ×）**：`v-btn icon="mdi-close"`…`aria-label="忽略本地草稿并关闭提示"`，`data-test="note-draft-recovery-close"`」→ **删除 × 按钮、删除 `recovery.close` key 与 `note-draft-recovery-close`；不再需要关闭类 `aria-label`** |
| 5 | §4.2 文案 | 「可附保存时间（若草稿带 `updatedAt`）」→ **必须展示**：`updatedAt` 为有限数字时渲染 `recovery.savedAt` 行，绝对时间 + 复用 `formatDateTime` |
| 6 | §4.2 文案 | 标题/描述两条之外无过期分支 → **新增过期态**：`recovery.conflictHint` 提示行 + 主按钮 `recovery.restoreWithConflict`（`data-test` 仍为 `note-draft-recovery-restore`） |
| 7 | §4.3 移动端 | 「关闭按钮固定在右上角不挤压文案（文本区右侧预留 32px）」→ **无关闭按钮**，不预留右侧空间；操作区仍在文案下方换行 |
| 8 | §1.2 五态表 `saved` 行 | 「短暂反馈**可加** `data-just-saved="true"`」→ **必须输出** `:data-just-saved="justSaved ? 'true' : undefined"` |
| 9 | §1.2 要点 2 | 「`prefers-reduced-motion: reduce` 下取消任何淡入/缩放」→ **不引入任何 `justSaved` 动效**，图标静态替换，reduce 无需新增规则 |
| 10 | §1.3 窄屏压缩策略 | 「`saved`：…根元素**可加** `:title="fullLabel"`」→ **不加 `title`**；窄屏保留对勾图标作为唯一成功信号 |
| 11 | §3.2 保存中 | 「点击「保存并离开」后该按钮 `:loading="true"`，其余两按钮 `disabled`，对话框 `:persistent="true"`」→ **追加**：`v-card-text` 内新增 `data-test="note-leave-busy"` 的 `role="status"` 文案行（`leave.saving`），busy 时不渲染错误提示 |
| 12 | §5 移动端适配汇总 | 「恢复横幅…右上角关闭按钮」→ **无关闭按钮**；「保存状态…`saved`/`saving` 仅保留图形」补充「`justSaved` 期间保留对勾图标」 |
| 13 | §6 状态机说明 | 「「恢复正文」横幅动作使 `saved` → `unsaved`」→ **补充**：恢复**过期**草稿直接 `saved` → `conflict`（横幅先给出过期提示，冲突框自动打开一次），不新增中间态 |
| 14 | §8.2 `data-test` 汇总 | 恢复条 `note-draft-recovery-banner / -restore / -ignore / -close` → **`note-draft-recovery-banner / -restore / -discard`**；离开框新增 **`note-leave-busy`** |
| 15 | §8.3 最小 i18n key 结构 | `recovery: { title, description, savedAt, restore, ignore, close }` → **`recovery: { title, description, savedAt, conflictHint, restore, restoreWithConflict, discard }`**；`leave` 新增 **`saving`** |
| 16 | §8.4 验收自检 | 现有 5 条之外**新增 3 条**：`justSaved` 无动效且输出 `data-just-saved`；离开框 busy 有可见文案与 `data-test`；过期草稿有提示行且恢复后直接进冲突框 |

---

## 8. 落地影响清单

### 8.1 i18n（`src/i18n/locales/zh-CN.ts` 与 `en.ts` 同步）

| 操作 | key |
| --- | --- |
| 新增 | `notes.editor.autosave.recovery.conflictHint`、`notes.editor.autosave.recovery.restoreWithConflict`、`notes.editor.autosave.recovery.discard`、`notes.editor.autosave.leave.saving` |
| 删除 | `notes.editor.autosave.recovery.ignore`、`notes.editor.autosave.recovery.close` |
| 启用（原文案不变） | `notes.editor.autosave.recovery.savedAt` |

### 8.2 `data-test` / 属性

| 操作 | 标识 |
| --- | --- |
| 删除 | `note-draft-recovery-close` |
| 改名 | `note-draft-recovery-ignore` → `note-draft-recovery-discard` |
| 新增 | `note-leave-busy`、根状态属性 `data-just-saved` |
| 不变 | `note-draft-recovery-banner`、`note-draft-recovery-restore`、`note-save-status`、`note-save-conflict-open`、冲突框与离开框既有 id |

### 8.3 组件与视图

| 文件 | 要点 |
| --- | --- |
| `src/components/notes/NoteDraftRecoveryBanner.vue` | 新增 `stale` / `savedAt` props；新增两行文本与 `formatDateTime` 复用；次按钮改「丢弃草稿」+ `color="error"` + 改名 `data-test`；删除 × 与其绝对定位样式、恢复对称内边距 |
| `src/components/notes/NoteLeaveDialog.vue` | 新增 `note-leave-busy` 文案行与 `leave.saving`；错误提示改为 `errorMessage !== '' && !busy` |
| `src/views/NotesView.vue` | 向横幅传 `stale` / `saved-at`；根状态 span 输出 `data-just-saved`；自动保存成功且草稿与已保存正文一致时清理草稿并卸载横幅 |

### 8.4 需同步更新的断言（实施代理负责）

- `tests/components/noteAutosaveDialogs.spec.ts`：横幅三个 `data-test` 改为两个（`-restore` / `-discard`）。
- `tests/views/notes.spec.ts`：`note-draft-recovery-ignore` / `-close` 相关断言改为 `-discard`；过期草稿用例补充提示行与 `restoreWithConflict` 文案断言；顶栏状态用例可新增 `data-just-saved` 断言。
