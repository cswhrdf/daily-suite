# 架构与关键约定

daily-suite 是前后端分离架构的家庭自用工具合集（Monorepo），首发功能包括便签、日历、待办与富文本笔记。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 后端 | Python 3.12 · Django 6 · DRF · simplejwt · Celery · PostgreSQL 19 · Redis（uv 管理） |
| 前端 | Vue 3 · TypeScript · Vite · Vuetify · Pinia · Vue Router（pnpm workspace） |
| 部署 | Docker Compose（双编排）· nginx · Cloudflare Tunnel · Caddy（内网 DNS-01 证书） |
| 质量 | ruff · mypy · pytest（100% 覆盖）· deptry · eslint · stylelint · vue-tsc · vitest |

## 目录结构

```text
daily-suite/
├── apps/
│   ├── backend/              # Django 项目（uv 管理：pyproject.toml + uv.lock）
│   └── web/                  # 用户级前端（pnpm workspace 成员）
├── docker/                   # backend.Dockerfile / caddy.Dockerfile / nginx.conf / Caddyfile（nginx 用官方镜像）
├── .github/                  # CI workflows（backend / frontend / report / security）
├── docker-compose.infra.yml  # 基础设施编排：postgres / redis
├── docker-compose.yml        # 应用编排：backend / celery / nginx + caddy / cloudflared（profile 控制）
├── pnpm-workspace.yaml       # pnpm workspace 清单（apps/*）
├── package.json / pnpm-lock.yaml
├── AGENTS.md                 # AI 编码代理指引
├── CONTRIBUTING.md           # 贡献指南
└── README.md
```

关键路径：

- 后端业务代码按功能域拆为 `apps/backend` 下的多个 app：`core`（共享基类/排序/行锁/OpenAPI 工厂）、`tags`、`stickynotes`、`todos`、`events`、`notes`、`plugins`、`dashboard`（首页聚合与全局搜索）；项目配置在 `apps/backend/config/`（settings 拆为 `base`/`dev`/`prod`/`test`）。
- 前端代码在 `apps/web/src/`。
- 部署编排与镜像在 `docker/`、`docker-compose*.yml`。

## 关键架构约定（改动时必须遵守）

### 配置

- settings 拆为 `config/settings/{base,dev,prod,test}.py`，用 `DJANGO_SETTINGS_MODULE` 切换。
- 必需配置用 `os.environ[...]` 读取，缺失即崩，不写默认值兜底。

### 认证

- Access Token 只放前端内存；Refresh Token 走 `httpOnly + Secure + SameSite=Lax` Cookie（配置在 `SIMPLE_JWT` 的自定义键，由 `config/auth_cookies.py` 读取）。
- 登录／刷新／登出视图刻意设置 `authentication_classes = ()`，靠 Cookie 工作，不要给它们加 JWT 认证类。

### 跨域

- 生产 nginx 同源（`/` 出 dist、`/api/` 反代 backend），不引入 `django-cors-headers`。
- 开发用 Vite proxy（`/api` 代理到 `127.0.0.1:8000`）。

### 数据库

- 开发与生产统一使用 PostgreSQL（`postgres:19-alpine` + `pg_trgm`），SQLite 仅用于临时脚本。
- `pg_trgm` 由 `docker/init/01_extensions.sql` 在首次初始化时启用，是中文／模糊检索的基础。

### 富文本图片

- 本地 `MEDIA_ROOT` 卷 + nginx `X-Accel-Redirect`（`/protected-media/` 内联 alias）。

### 笔记互链与后续语法候选

- 当前 L1 已支持 `[[标题]]`、`[[标题|别名]]`、`[[标题#小节]]`、`[[@用户名/标题]]`（含别名/锚点组合）及快捷栏「插入笔记链接」选择器；解析底座在 `apps/backend/notes/services/wikilinks.py` 与 `apps/web/src/utils/noteGraph.ts`，预览渲染在 `apps/web/src/components/notes/extensions/wikilink.ts`，插入语法拼装在 `apps/web/src/components/notes/noteLinkSyntax.ts`。
- 后续迭代候选（尚未实现，捷径入口以禁用占位呈现）：L2 嵌入 `![[标题]]`/`![[@用户名/标题]]`（自嵌入/循环嵌套深度上限 3）、L3 块引用 `[[标题^块]]`（需先定义 `^id` 块标记与高亮）、L4 路径 `[[文件夹/标题]]`（需公开文件夹路径只读接口与 `/` 标题兼容策略）。

### HTTPS

- `SECURE_SSL_REDIRECT=true`（当前）。
- HSTS 默认关闭子域覆盖与 preload（`SECURE_HSTS_INCLUDE_SUBDOMAINS`／`PRELOAD` 可由环境变量控制）。
- 公网走 Cloudflare Tunnel（cloudflared），内网走 Caddy DNS-01（自建镜像），两层都反代 `nginx:80`。

### admin 静态

- DEBUG 下由 Django 托管，不引入 collectstatic／whitenoise（后台后续重写）。

## 易踩的坑

- **Caddy 官方镜像不含 `dns.providers.cloudflare`**，必须用 `docker/caddy.Dockerfile`（xcaddy `--with caddy-dns/cloudflare`）自建，不要改回官方镜像。
- **重建 backend 后 nginx 会 502**：nginx upstream 使用启动时解析的静态 IP，执行一次 `docker compose ... restart nginx` 即可。
- **开启 `SECURE_SSL_REDIRECT` 后探活会被 301**：backend／nginx 健康检查必须带 `X-Forwarded-Proto: https` 头；nginx `geo` 已信任 `127.0.0.1/32`。改探活时不要丢掉这个头。
- **postgres 18+ 的 PGDATA 在 `/var/lib/postgresql/<major>/docker`**，命名卷要挂父目录 `/var/lib/postgresql`，否则数据会写入匿名卷。
- **Django 6.0 + django-celery-beat 2.9 是刻意降级**（beat 2.1.0 与 Celery 5.7 的 zoneinfo 不兼容）。升级前先看 `apps/backend/pyproject.toml` 顶部 TODO 与 celery 仓库 issue #1079。
- **登录端点必须带尾斜杠** `/api/auth/login/`，不带会 301，浏览器把 POST 降级为 GET，得到 405。
- **对话框与卡片圆角必须统一**：使用 `rounded="lg"`，移动端全屏面板使用 `'0'`，禁止 `rounded="xl"` 等过大圆角。详见 [质量门禁](quality-gates.md)。
- **`pnpm` 需在 `PATH`**（本机 WSL 若未安装，参考 `.vscode/tasks.json` 里的绝对路径）；安装必须 `--frozen-lockfile`。

## 相关文档

- 本地开发：[快速开始与本地开发](getting-started.md)
- 部署：[容器部署](deployment.md)
- 门禁：[质量门禁](quality-gates.md)
- 流水线：[CI/CD 流水线](ci-cd.md)
