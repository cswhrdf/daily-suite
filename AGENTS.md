# AGENTS.md

面向 AI 编码代理的仓库级指引。本仓库是家庭自用工具合集「daily-suite」的前后端分离 Monorepo。

## 项目概览

- `apps/backend/`：Django 6.0 + DRF + simplejwt + Celery + PostgreSQL + Redis，由 **uv** 管理（`pyproject.toml` + `uv.lock`）。
- `apps/web/`：Vue 3 + TypeScript + Vite + Vuetify + Pinia + Vue Router，由 **pnpm workspace** 管理（锁文件在仓库根）。
- 部署：Docker Compose 双编排 —— `docker-compose.infra.yml`（postgres/redis，创建 `home-toolkit-net`）与 `docker-compose.yml`（migrate/backend/celery-worker/celery-beat/nginx + caddy/cloudflared 两个 profile 服务）。两份 compose 当前仅作本地开发配置，实际部署用另一套配置。

更完整的技术栈、目录结构与设计取舍见 [docs/architecture.md](docs/architecture.md)；部署拓扑与 `.env` 必填项见 [docs/deployment.md](docs/deployment.md)。

## 常用命令

后端（`apps/backend`，用 uv；从仓库根可用 `uv --directory apps/backend run ...`）：

- 安装：`uv sync --locked`
- lint：`uv run ruff check .`
- 类型：`uv run mypy`
- 测试：`uv run pytest --cov=config --cov=core --cov=tags --cov=stickynotes --cov=todos --cov=events --cov=notes --cov=plugins --cov=dashboard --cov-fail-under=100`（分支覆盖也计入；交互式跑单个测试可省略 --cov 参数）
- 依赖审计：`uv run deptry .`

前端（仓库根，pnpm）：

- 安装：`pnpm install --frozen-lockfile`
- 检查：`pnpm run lint` / `pnpm run lint:style` / `pnpm run typecheck` / `pnpm run test`
- 构建：`pnpm run build`

容器（合并两个 compose 文件）：

- `docker compose -f docker-compose.infra.yml -f docker-compose.yml up -d`
- 公网隧道：追加 `--profile tunnel`；内网证书：追加 `--profile tls`

环境准备、`.env` 填写与开发服务器的完整步骤见 [docs/getting-started.md](docs/getting-started.md)。

## 关键架构约定（改动时必须遵守）

- **配置**：settings 拆为 `config/settings/{base,dev,prod,test,e2e}.py`，用 `DJANGO_SETTINGS_MODULE` 切换（`e2e` 继承 `dev` 仅关闭 DRF 限流，供真实后端 E2E 冒烟）；必需配置用 `os.environ[...]` 读取，缺失即崩，不写默认值兜底。
- **认证**：Access Token 只放前端内存；Refresh Token 走 `httpOnly + Secure + SameSite=Lax` Cookie（配置在 `SIMPLE_JWT` 的自定义键，由 `config/auth_cookies.py` 读取）。登录/刷新/登出视图刻意 `authentication_classes = ()`，靠 Cookie 工作，别给它们加 JWT 认证类。
- **跨域**：生产 nginx 同源（`/` 出 dist、`/api/` 反代 backend），不引入 `django-cors-headers`；开发用 Vite proxy。
- **数据库**：开发与生产统一 PostgreSQL（`postgres:19-alpine` + `pg_trgm`），SQLite 仅临时脚本。
- **富文本图片**：本地 `MEDIA_ROOT` 卷 + nginx `X-Accel-Redirect`（`/protected-media/` 内联 alias）。
- **笔记 HTML 样式插件**：`html_style` 默认关闭，开启后允许受控 class 结构化 HTML（`div/span/section` + 白名单 class）与受限 `<style>` CSS；CSS 经 `css-tree` 黑名单净化（禁 `url()`/`@import`/`@font-face`、`position: fixed/absolute`、自定义属性与 `behavior`），再用 `@scope` 限定到单篇笔记独立作用域；预览正文渲染在 `NotePreview.vue` 的 Shadow DOM 内，正文安全由前端渲染层负责（后端 `content_md` 原样落库，`nh3` 只清洗搜索索引）。
- **笔记公开分享**：笔记/文件夹 `is_public` 仅 owner 可 PATCH；文件夹公开递归生效，可见性读取时实时判定、不落快照。共享范围仅同一实例内已登录用户，匿名不可见；公开笔记只读且可复制为我的笔记，不暴露作者 `folder_id`/`position`。共享列表包含自己公开的笔记（用于展示「我的」标记），共享索引排除自己的笔记；owner 仍可读取共享详情。公开文件夹下笔记的抬头按有效可见性显示为「已公开（继承）」且禁用单独切换，不提供笔记级私有覆盖，需取消应修改文件夹公开状态或移出该文件夹。
- **共享接口**：`GET /api/notes/shared/`（分页，`search`/`author`/`title` 筛选，含自己公开的笔记）、`GET /api/notes/shared/<id>/`（含 `content_md` 与作者 `resolved_plugins`）、`POST /api/notes/shared/<id>/copy/`（仅可复制其他用户的公开笔记，原样复制 `content_md` 并重算 `content_text`/`position`，作者生效样式以 `<style>` 块追加到副本正文末尾，不改动当前用户的样式模板与绑定）、`GET /api/notes/shared/index/`（仅 `{id, username, title}` 精简数组，排除自己与私有、不含正文）、`GET /api/notes/shared/folders/`（`{id, title, username, folder_path}` 路径索引，根目录 `[]`、无公开文件夹链 `null`，排除自己）、`GET /api/notes/shared/authors/`（用户层 `{id, username, note_count}`，含自己）、`GET /api/notes/shared/authors/<username>/folders/`（分页文件夹节点 `{path, note_count}`，未分组桶 `path=null` 排最后）、`GET /api/notes/shared/authors/<username>/notes/?folder=`（分页节点下笔记，`folder` 取 `ungrouped` 或 JSON 字符串数组）。全部复用全局 `IsAuthenticated`，匿名 401。
- **共享页目录树与单搜索框**：`/notes/shared` 与嵌套子路由 `/notes/shared/:id` 组成双栏只读工作区（目录树 + 详情），目录按「用户 → 文件夹（含未分组桶）→ 笔记」三层懒加载并分页，节点缓存不重发；搜索框语法为 `@用户名`（作者精确）、`#标题`（标题模糊，引号短语含空格）、裸词（标题+正文），多标签 AND、多个同类取首个并提示，条件非空切换为 `listShared` 搜索结果模式并按用户分组。前端解析在 `utils/sharedSearch.ts`（`parseSharedSearch`），状态在 `stores/sharedNotes.ts`，组件 `SharedNotesBrowser.vue` / `SharedNotesSearchField.vue`；`shared/index` 与 `shared/folders` 的「排除自己」语义不变（互链依赖）。
- **当前用户信息**：`GET /api/auth/me/` 返回 `{id, username}`；前端在 `stores/auth.ts` 的 `me` 缓存，登录/刷新会话后 `fetchMe()` 拉取，失败静默降级不阻断登录。
- **日历待办点击与返回日历**：日历里的待办仍是只读投影（`data-readonly="true"`，不可拖拽改期），点击待办不再跳页，由 `CalendarView.vue` 选中实体并弹出 `components/calendar/CalendarTodoDialog.vue` 只读详情（状态/到期/优先级/标签/描述/子任务摘要，`<dl>` 结构 + `aria-label` 提供可访问名称）；弹层内只允许「完成 / 恢复」（走 `todosStore.setStatus`，成功不弹提示，失败 `calendar.feedback.rollback`）与「在待办页打开」。跳转用 `/todos?todo=<id>&from=calendar&calendar_view=<view>&calendar_date=<date>`，参数名刻意避开 `view`/`date` 以免撞待办筛选；待办页据此显示「返回日历」（`backToCalendar`），`queryFromFilters` 经 `calendarReturnQuery()` 保留这三个参数，关闭编辑面板只清 `todo`/`create`；关闭弹层把焦点还给触发元素，元素已卸载则跳过。
- **首页迷你月历标记**：`GET /api/dashboard/` 的 `mini_calendar` 逐日返回 `has_events`、`has_due_todos`（未完成到期待办）与 `has_completed_todos`（该日到期且已完成的待办，或完成时刻落在该日——重复任务完成后时间段滚动到下一次，只有完成时刻能在完成当日留标），与日历视图一致保留已完成待办；首页勾选今日待办成功后由 `stores/dashboard.ts` 的 `refreshMiniCalendar()` 按 `miniCalendarMonth` 静默重取标记（不切换加载态、不重取今日成员关系），失败只提示不回滚勾选。`MiniCalendar.vue` 的三种标记以形状 + 颜色双重编码（实心圆=日程、空心圆=未完成待办、实心方=已完成待办），选中格底色即 `primary`，故改用 `on-primary` 单一墨色仅靠形状区分，不得再写一刀切覆盖所有标记的 `background` 规则。
- **笔记样式模板与绑定**：`NoteStyle`/`NoteStyleBinding`（`apps/backend/notes/models/style.py`）为每用户独立的纯 CSS 模板，按 `scope_type`（`user`/`folder`/`note`）+ `scope_id` 多对多绑定（同一作用域可绑定多份、同一份不重复绑定）；解析按「笔记自身（可多份）> 沿父链最近已绑定祖先文件夹（可多份）> 用户全局（可多份）> 空」就近覆盖（`notes/services/style.py` 的 `resolve_note_styles`），同一层级多份样式全部叠加，`css` 后端原样落库由前端净化。接口：`/api/note-styles/` CRUD + `POST /api/note-styles/<id>/global-bind/`（`{bound: bool}`，全局绑定可多选）；`Note`/`Folder` 可写 `style_ids` 完整覆盖绑定（`[]` 清空、越权 400 定位到 `style_ids`）；笔记详情 `resolved_styles` 返回样式对象数组，共享详情返回作者解析的 CSS 字符串数组。前端 `/notes/styles` 样式设计页（每份样式独立全局绑定开关；CSS 编辑区为 CodeMirror，用 `@codemirror/lang-css` 提供语法高亮与属性补全，撤销/重做走 CodeMirror history；编辑区容器宽 ≥ 720px 时左右分屏（编辑器 ｜ 实时预览），桌面预览开关默认开启且可关闭为编辑器整行并持久化 `daily-suite.note-styles.preview-visible`，容器宽 < 720px 退化为单栏「编辑/预览」分段切换；实时预览复用 `NotePreview`，内置示例 Markdown 作宿主、仅开启 `html_style` 插件，原始草稿 CSS 经 `sanitizeNoteCss` + `buildScopedNoteCss` 注入并 300ms 防抖，状态簇区分 idle（新建空草稿）/ 未保存 / 保存中 / 已保存（短暂 ✓）/ 离线排队 / 保存失败+重试；保存走 `useStyleAutosave`（名称 + CSS 一起防抖自动 PATCH，新建样式名称非空后防抖自动 POST，无版本冲突态），工具栏右簇保留「保存」主按钮（与 `Ctrl/Cmd+S` 共用同一禁用 guard 立即 flush，手动成功/失败弹一次 snackbar）与「删除」按钮（`color="error" variant="text"`，作用于当前选中样式，新建占位态/保存中/确认中禁用，自带删除确认弹窗；样式页不再提供「重置」按钮）；离开路由、切换样式、新建样式均走三选离开弹窗（`EditorLeaveDialog`，取消 / 放弃修改 / 保存并…，名称为空时禁用保存并给出提示）并有 `beforeunload` 兜底）、右键菜单「样式设置」→ `StylePickerDialog.vue`（本层多选 + 上层继承只读禁选行，PATCH `style_ids`），文件夹/笔记插件对话框已移除、仅保留顶栏用户级插件入口（后端 PluginConfig 能力不动）；树行只显示本层自身状态（文件夹/笔记 `style_ids` 非空显示 `mdi-palette`，笔记自身公开显示 `mdi-earth`，`NotesBrowser` 头部常驻样式设计页入口按钮（`mdi-palette-outline`/`mdi-palette`，全局绑定时 `primary` 并在 tooltip 显示份数，直达 `/notes/styles`），不显示样式名/继承）；`NotePreview.vue` 通过 `resolvedStyleCssList` 以 `data-bound-style` 注入净化+作用域化后的绑定样式；共享列表/详情保留 `/notes/shared` 子路由但全局导航已移除，两页统一用 `NotesViewSwitch` 分段按钮切换（笔记页 `fill`、共享页 `hug`，激活段 `aria-current="page"`）。
- **笔记互链语法**：支持 L1–L4：`[[标题]]`、别名 `|`（取最末）、锚点 `#`（取首个；同名小节可用 `#N` 取第 N 个，如 `[[标题#小节#2]]`，完整文本优先、未命中再按序号回退）、跨用户 `@用户名/标题`（`@` 仅开头，首个 `/` 拆用户名与标题）；L2 嵌入 `![[...]]`（含别名/锚点/块，锚点只嵌入对应小节（带 `#N` 时仅嵌入第 N 个同名小节），块嵌入仅在该小块存在且唯一时从块所在段落起裁剪对应块，带锚点时先限定小节范围、块不在范围内或缺失/重复时回退到小节/全文，加载/失败/循环/自嵌入/深度超过 3 分别降级，公开嵌入异步加载并缓存，嵌套上限 3）；L3 块引用 `[[标题^块]]`（`^` 在锚点之前、块 ID 仅 `[A-Za-z0-9_-]+`，`\^` 转义；目标 Markdown 在段落/列表行尾以空白分隔写 `^id`、代码块最后一条非空行写 `^id`，预览隐藏标记，跳转后滚动并高亮目标块；块缺失失效、重复按歧义提示，公开块仅在缓存内容可用时校验）；L4 路径 `[[文件夹/标题]]` / `[[@用户名/文件夹/标题]]`（完整标题优先命中，未命中才按 `/` 逐层回退文件夹路径；公开路径来自 `GET /api/notes/shared/folders/`，私有文件夹路径不暴露）。`[[标题]]` 只解析自己的笔记，图谱不纳入公开笔记；跨用户按 `username` 大小写敏感匹配公开笔记，零命中失效、多命中歧义选择器，`[[@当前用户名/标题]]` 按自己的链接解析；共享详情非 owner 的 `[[标题]]` 按失效渲染。前后端解析底座 `notes/services/wikilinks.py` 与 `utils/noteGraph.ts` 必须同步，解析辅助在 `utils/noteResolution.ts` / `utils/noteBlocks.ts`，预览渲染在 `components/notes/extensions/{wikilink,blockMarkers}.ts`，导出保留原文不展开（嵌入不递归展开、块标记按原文保留）。
- **插入笔记链接与快捷键**：编辑器格式工具栏「插入笔记链接」选择器（自己的 + 公开笔记、别名/锚点、文件夹路径、块 ID、嵌入开关与非法输入轻量校验、公开搜索直连 `listShared`）按 `![[@用户名/文件夹/标题^块#锚点|别名]]` 顺序拼装 L1–L4 语法；选中笔记后自动回填文件夹路径与别名（已有选区或用户手改的别名保留，切换笔记时路径重新回填），小节与块 ID 字段从目标笔记正文联想（同名小节逐条展示并可用 `#N` 选择第 N 个，Markdown 标题与块标记 `^id` 摘要，可自由输入，共享笔记正文复用 `loadSharedContent` 缓存；输入小节后块 ID 联想仅包含该小节范围内的块，小节不存在或范围内无块时给出提示）。快捷键由 `utils/shortcuts.ts` 统一定义（全局搜索 `Ctrl/Cmd+K`、快捷键面板 `Ctrl/Cmd+/`、笔记页搜索 `Ctrl/Cmd+Shift+F`、新建笔记 `Ctrl/Cmd+Alt+N`、新建文件夹 `Ctrl/Cmd+Alt+F`、重命名 `F2`、便签与标签提交 `Ctrl/Cmd+Enter` 等），输入框内不拦截普通字符，控件同步 `aria-keyshortcuts`，可见键位文案统一由 `SHORTCUTS` 规格派生（i18n 只提供动作名）。快捷键面板由顶栏 `mdi-keyboard-outline` 入口打开，数据来自 `stores/ui.ts` 的 `registeredShortcuts`：组件通过 `useShortcut(..., { register: 'global' | 'page' | 'overlay' })` 或显式 `registerShortcuts` 在挂载期登记、卸载时自动注销，面板按 `SHORTCUT_CATALOG` 补全元数据，不要在路由 `meta` 写静态快捷键清单。编辑器内的 `[[` 补全除标题外也联想小节与块：不出现 `#`/`^` 时补全标题（`noteTitles`），出现 `#` 时按目标标题的正文补全小节（同名小节按出现顺序追加 `#N`），出现 `^` 时按正文补全块 ID（去重），标题正文取自 `noteContents`（标题 → 正文表，同名标题取首篇）；笔记源码与样式 CSS 两个 CodeMirror 编辑器的补全弹层都用 `Tab` 接受候选（`acceptCompletion` 绑定，Enter 仍可接受，弹层未打开时让出事件保持原有焦点行为）。格式工具栏内联命令（加粗 `**` / 斜体 `*` / 删除
线 `~~`，删除线按钮位于 inline 组第 3 位，图标 `mdi-format-strikethrough-variant`）
按纯文本模式匹配切换：选区自身带标记、选区两侧紧邻标记、空选区落在同行标记段内文时
取消该层标记（空选区取消后光标留在内文原偏移）；单侧命中、标记内文为空或带首尾空
白、位于围栏代码块或行内代码内一律降级为包裹。加粗/删除线两侧连续段不短于标记即
算已格式化；斜体按星号段等长且为奇数判定（`**粗**` 内点斜体包裹成 `***粗***`，再
点剥一颗回到 `**粗**`），实现在 `components/notes/markdownCommands.ts`。源码编辑器
选中文本后键入 `*` / `~` 会把该字符插到选区两侧并保持内文选区（连续两次自然叠成
`**`/`~~`，位于围栏或行内代码内时保持字面插入）；键入 `` ` `` 复用代码块命令：单行
选区切换行内代码、多行选区切换围栏并可在围栏内再次键入取消，命令返回 `null` 时保
持字面插入；无选区、多字符粘贴与 IME 组合输入同样保持字面插入；`inputHandler` 返回
`true` 时必须派发事务，不得只吞输入不派发，否则浏览器已改动的 DOM 会与文档失同步；
实现在 `noteCodeMirror.ts` 的 `inputHandler`。引用按钮（block 组，图标 `mdi-greater-than`）按行切换：选区非空行全以 `>` 开头时每行剥一层 `>` 及其后至多一个空格，否则只给未引用行补 `> `，空行跳过；折叠光标按所在整行增删量偏移并夹紧到行首。代码块按钮按选区分流：单行选区切换行内代码（选区自身或两侧紧邻等长反引号段时剥一层，其余包裹；位于围栏代码块内只包裹不取消），多行选区切换围栏（首尾两行都是围栏行、或选区落在围栏块内部时删除对应围栏行并保留中间内容，内部选区按删掉前缀平移；仅一侧命中或选区只有换行时返回 `null` 空操作），空选区仍插入围栏占位；`createMarkdownEdit` 返回 `null` 时 `NoteSourceEditor` 跳过应用。
- **HTTPS**：`SECURE_SSL_REDIRECT=true`（当前）；HSTS 默认关子域覆盖/preload（`SECURE_HSTS_INCLUDE_SUBDOMAINS`/`PRELOAD` env 可控）。公网走 Cloudflare Tunnel（cloudflared），内网走 Caddy DNS-01（自建镜像），两层都反代 `nginx:80`。
- **admin 静态**：DEBUG 下由 Django 托管，不引入 collectstatic/whitenoise（后台后续重写）。

## 质量门禁（改动必须全绿）

- **后端**：ruff `select=["ALL"]`；mypy `strict=true` + django/drf 插件，`files=["config","tests"]`；pytest 覆盖率 `fail_under=100`、`branch=true`；deptry 依赖审计。
- **前端**：eslint / stylelint / vue-tsc / vitest 一律 `--max-warnings 0`。
- **中文标点**：因中文 docstring 用全角句号，`D400`/`D415`/`RUF001-003` 等已豁免——**新增 docstring/注释也用中文 + 全角标点**，别引入 ASCII 风格破坏一致性。
- **脚手架豁免**：manage/asgi/wsgi/celery/settings 在 pytest `omit` 里。
- **deptry 误报**：`per_rule_ignores` 已登记「命令行调用、settings 字符串路径、预留依赖、测试专用」等间接依赖；新增依赖被 DEP002 误报时按同样方式登记并注明理由，别直接删依赖。

完整命令、配置位置与豁免细则见 [docs/quality-gates.md](docs/quality-gates.md)。

## 易踩的坑

- **Caddy 官方镜像不含 `dns.providers.cloudflare`**，必须用 `docker/caddy.Dockerfile`（xcaddy `--with caddy-dns/cloudflare`）自建，别改回官方镜像。
- **重建 backend 后 nginx 会 502**：nginx upstream 用启动时解析的静态 IP，`docker compose ... restart nginx` 一次即可。
- **开启 `SECURE_SSL_REDIRECT` 后探活会被 301**：backend/nginx 健康检查必须带 `X-Forwarded-Proto: https` 头；nginx `geo` 已信任 `127.0.0.1/32`。改探活时别丢掉这个头。
- **postgres 18+ 的 PGDATA 在 `/var/lib/postgresql/<major>/docker`**，命名卷要挂父目录 `/var/lib/postgresql`，否则数据写进匿名卷。
- **Django 6.0 + django-celery-beat 2.9 是刻意降级**（beat 2.1.0 与 Celery 5.7 zoneinfo 不兼容）。升级 Django 6.1 前先看 `apps/backend/pyproject.toml` 顶部 TODO 与 celery 仓库 issue #1079。
- **登录端点必须带尾斜杠** `/api/auth/login/`，不带会 301，浏览器把 POST 降级成 GET 得到 405。
- **共享索引不含自己**：`GET /api/notes/shared/index/` 只返回他人可见公开笔记；`[[@当前用户名/标题]]`/自身跨用户引用由前端自己的 `titleIndex`/`selfIndex` 解析，别把后端索引改回包含自己；共享详情非 owner 的 `[[标题]]` 必须传空 `noteIndex`，仅 `[[@me/标题]]` 使用自己的 `selfIndex`。
- **对话框与卡片圆角必须统一**：使用 `rounded="lg"`，移动端全屏面板使用 `'0'`；禁止使用 `rounded="xl"` 等过大圆角，避免观感突兀，新增弹窗也沿用该约定。圆角、层级、边框与间距的完整档位见 [主题样式](docs/design/theme-styles.md)。
- **预览 Shadow DOM 里的 KaTeX 与 Mermaid**：影子树内的 `@font-face` 不会被浏览器注册，故 `NotePreview.vue` 必须在文档级再引入 `katex/dist/katex.min.css` 注册字体（影子树内仍注入样式规则本体），否则公式回退到系统字体、符号变形；Mermaid 必须 `htmlLabels: false`（HTML 标签在 `foreignObject` 里会被只放行 SVG 的净化配置剥离，节点变空白），并按当前 Vuetify 主题 token 以 `theme: 'base'` + `themeVariables`（`utils/mermaidTheme.ts`）在每次渲染前重新初始化，主题切换时才整篇重渲染。
- **描述文本域自适应上限**：日程与待办的描述字段统一用 `composables/useDescriptionField.ts` 的 `DESCRIPTION_ROWS` 与 `useDescriptionMaxHeight()`（桌面 35vh 封顶 480px、移动 30vh 封顶 320px），上限只能通过 Vuetify `:max-height` 传数值 px；用 scoped CSS 覆盖 `--v-textarea-max-height` 不会置位 `v-textarea--capped`，超长内容会被裁切且无法滚动。
- **pnpm 需在 PATH**（本机 WSL 若未装，参考 `.vscode/tasks.json` 里的绝对路径）；安装必须 `--frozen-lockfile`。

## 基础镜像更新

- **单一事实来源**：`docker/backend.Dockerfile` 与 `docker/caddy.Dockerfile` 的 `FROM` 行；`security.yml` 的 `trivy-image` 矩阵由 `base-images` job 调用 `.github/scripts/base_images.py` 解析后注入，改镜像只需改这两处。
- **nginx 不自建镜像**：使用官方 `nginx:1.31-alpine` 浮动 tag（本地开发用），`docker/nginx.conf` 与前端 `apps/web/dist` 由 compose 以只读挂载提供，dist 由发布流程（或本地 `pnpm build`）预先生成。该镜像目前不纳入 Trivy 镜像扫描；生产部署配置建立后再另行纳入扫描与版本更新。
- **`FROM` 必须是字面量**：不要写成 `python:${PYTHON_VERSION}-slim-bookworm` 这类变量形式，否则自动加 digest 的工具无法可靠改写。
- **Renovate 负责 docker**：`renovate.json` 只启用 `dockerfile` manager，`docker:pinDigests` 把 `FROM` 固定为 `tag@sha256:<digest>` 并持续更新（含 `docker/caddy.Dockerfile`）；`# syntax=` 引用的 `docker/dockerfile`、`COPY --from` 的 uv 镜像已显式关闭，保持人工维护。`docker-compose.yml` 不在 Renovate 的 `dockerfile` manager 覆盖范围内（且其 nginx 镜像不参与 Trivy 镜像扫描），因此不做自动 digest 更新。
- **与 Dependabot 分工**：Dependabot 继续管 uv / npm / github-actions，`dependabot-auto-approve.yml` 的兼容性评分门禁不变；Renovate PR 的 actor 不是 `dependabot[bot]`，不会被自动 approve/merge，需人工评审。

接入步骤、digest 更新机制与本地校验命令见 [docs/base-image-updates.md](docs/base-image-updates.md)。

## 计划文档约束

项目里 `PLAN*.md` 仅用于计划与进度追踪，**不是代码/配置/构建的事实来源**。任何源代码、配置、Dockerfile、CI、注释、日志都不得引用计划文档的内容（如「阶段 N」「PLAN」字样）。正式约定写进源码、配置或本文件，不能只存在于计划文档里。

## 关键文件

- 后端配置：`apps/backend/config/settings/*.py`；认证：`apps/backend/config/auth_views.py`、`auth_cookies.py`、`auth_serializers.py`；路由：`apps/backend/config/urls.py`
- 笔记与共享：后端 `apps/backend/notes/`（`services/visibility.py`、`services/wikilinks.py`、`services/style.py`、`models/style.py`、`views.py`、`serializers.py`、`filters.py`）；前端 `apps/web/src/{views/NotesView.vue, views/SharedNotesView.vue, views/SharedNoteDetailView.vue, views/NoteStylesView.vue, components/notes/, stores/notes.ts, stores/styles.ts, api/styles.ts, utils/noteGraph.ts, utils/shortcuts.ts, composables/useShortcut.ts}`
- 前端通用：`apps/web/src/`（`api/http.ts`、`stores/auth.ts`、`router/guard.ts`、`views/LoginView.vue`）；`apps/web/vite.config.ts`
- 部署：`docker-compose.yml`、`docker-compose.infra.yml`、`docker/{nginx.conf, Caddyfile, caddy.Dockerfile, backend.Dockerfile}`
- 基础镜像自动化：`renovate.json`、`.github/scripts/base_images.py`、`.github/workflows/security.yml`
- 通用文档：`docs/getting-started.md`、`docs/deployment.md`、`docs/architecture.md`、`docs/quality-gates.md`、`docs/ci-cd.md`、`docs/base-image-updates.md`
