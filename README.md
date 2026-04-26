# NextPanel

开源自部署的代理节点管理面板，支持一键安装、多协议节点部署、订阅生成与分享。

---

> ## ❌ 已撤销的迭代:`feature/direct-cdn-rule`
>
> **结论:此分支生产部署后回滚,生产已重置为 `feature/custom-ai-provider` HEAD。**
>
> ### 尝试的目标
>
> 给 OpenClash 用户加一条 `RULE-SET,direct-cdn,DIRECT` 让 Steam 商店/下载流量直连国内 CDN(用户原始需求:Steam 等国内有 CDN 的服务不要走代理)。
>
> ### 实际发生
>
> 1. **第一版**(commit `94ff1e7`):规则集含 4 个 Steam 域名(steampowered.com / steamcontent.com / steamstatic.com / steamserver.net)。生产部署后用户反馈 **Steam 客户端下载报无网络** —— `+.steamcontent.com` 直连命中海外 Akamai CDN,该用户 ISP 路由不通。
> 2. **热修**(commit `221ef16`):缩小到只剩 `+.steampowered.com`,期望商店直连+下载兜底走代理。结果用户反馈 **商店打不开** —— `+.steampowered.com` 直连在该用户网络下也失败。
> 3. **结论**:该用户的 ISP/DNS 对 Steam 全系列直连都不友好。任何 Steam 域名 DIRECT 都会破坏体验。该用户的最佳方案是 Steam 全部走代理(本来现有 `MATCH → 漏网之鱼 → 节点选择` 的兜底就能干这个,不需要 direct-cdn)。
>
> ### 留下了什么(可复用)
>
> - `docs/superpowers/specs/2026-04-26-direct-cdn-rule-design.md` — 设计文档
> - `docs/superpowers/plans/2026-04-26-direct-cdn-rule.md` — 实施计划
> - 13 个测试用例(rules.service + uri-builder)— 验证 staticContent 机制可工作
> - **`RuleDef.staticContent` 这个抽象本身是好的** — 以后真要做面板自管的内联规则集(比如某些用户网络真有可靠 China CDN 的服务),代码模板已就绪
>
> ### 教训
>
> Steam 等国内有 CDN 的服务直连这类需求**严重依赖用户具体 ISP / DNS / 路由**。同样的规则在不同网络环境结果可以是相反的。下次类似需求需要先在用户实际环境测一下 `curl --resolve` 或直接查 DNS 解析,再决定是否做规则。
>
> ---

> ## ⚙️ 当前开发分支:`feature/custom-ai-provider`
>
> **本分支不会合入 `main`,合并前请确认。** 仅用于本次迭代的开发与验证。
>
> ### ✅ 状态:已完成 staging 验收 + prod 部署(2026-04-26)
>
> | 环境 | URL | 状态 | 验证 |
> |---|---|---|---|
> | **Staging** | https://staging.pomeloagi.com | 跑 `feature/custom-ai-provider` HEAD | ✅ 后端 API 单元测试 + 端到端校验全过(创建/更新/preserve/switch/invalid URL/localhost URL),前端 UI 验证(provider 下拉、Base URL 编辑、AutoComplete 模型),DeepSeek 真实 key 测试连接成功 |
> | **Production** | https://pomeloagi.com | 跑 `feature/custom-ai-provider` HEAD(同 staging) | ✅ `prisma migrate deploy` 应用迁移 + `pm2 reload` 平滑重启(< 3s 中断),老功能(服务器列表、节点、订阅、登录)全部回归通过,新 AI Provider 设置页可访问 |
>
> Pre-deploy 备份在服务器:`/opt/backups/nextpanel/pre-ai-provider-20260425-155252.sql`(8.6MB)
>
> Staging 环境保留中,后续迭代会复用。
>
> ### 迭代目标
>
> 给 NextPanel 现有的 AI 集成模块(`apps/server/src/openrouter/`)加上**自定义 AI Provider**支持,让用户除了 OpenRouter 之外还能选用国内大模型(尤其 **MiniMax**)、OpenAI、DeepSeek、Kimi、智谱、通义,或任意 OpenAI 兼容端点。
>
> ### 迭代细节
>
> - **路径**:轻量改造(路径 1)。原 `OpenRouterSetting` 表加一列 `baseURL`,模块/路由/加密字段全部保持原名,**最小化改动**
> - **预设清单(8 项)**:OpenRouter / OpenAI / DeepSeek / MiniMax / Kimi / 智谱 GLM / 通义千问 / 自定义。预设写在前端常量 `apps/web/src/lib/ai-providers.ts`
> - **MiniMax**:走新版 OpenAI 兼容 API(`https://api.minimax.chat/v1/chat/completions`),默认模型 `MiniMax-Text-01`
> - **不重命名,不引入适配器层,不做多套配置切换** — 全部为 YAGNI 决策,详见 [设计文档](docs/superpowers/specs/2026-04-25-custom-ai-provider-design.md)
> - **生产兼容**:Postgres `ALTER TABLE ADD COLUMN ... DEFAULT` 即时执行,新列默认值指向 OpenRouter,**已有配置零行为变化**
>
> ### 迭代范围
>
> | 文件 | 改动类型 | 行数预估 |
> |---|---|---|
> | `apps/server/prisma/schema.prisma` | 加 1 列 | +1 |
> | `apps/server/prisma/migrations/{TIMESTAMP}_add_baseurl_to_openrouter/migration.sql` | 新增(prisma 自动生成) | +2 |
> | `apps/server/src/openrouter/openrouter.service.ts` | 替换 3 处硬编码 URL | ~5 |
> | `apps/server/src/openrouter/openrouter-settings.service.ts` | 加 baseURL 读写 | ~10 |
> | `apps/server/src/openrouter/dto/update-openrouter-settings.dto.ts` | 加字段 | ~5 |
> | `apps/web/src/lib/ai-providers.ts` | 新增预设常量 | +20 |
> | `apps/web/src/app/(dashboard)/settings/openrouter/page.tsx` | 加 Provider 下拉 + Base URL 字段 | ~50 |
> | 总计 | | **~95 行** |
>
> ### 部署到生产的步骤(本分支测试通过后)
>
> ```bash
> # 在生产服务器上(/opt/apps/nextpanel)
> git fetch origin
> git checkout feature/custom-ai-provider
> pnpm install
> pnpm -r build
> cd apps/server && pnpm exec prisma migrate deploy
> pm2 reload nextpanel-server nextpanel-web   # 平滑重启,中断 < 3 秒
> ```
>
> ### 回滚
>
> ```bash
> git checkout main
> pnpm -r build
> pm2 reload nextpanel-server nextpanel-web
> # DB 新列保留无害,代码不引用即可;真要 drop 见设计文档
> ```
>
> 完整设计与决策记录见 [docs/superpowers/specs/2026-04-25-custom-ai-provider-design.md](docs/superpowers/specs/2026-04-25-custom-ai-provider-design.md)。

---

## 功能一览

### 服务器管理
- SSH 接入（密码/密钥），实时监控 CPU、内存、磁盘、网络
- 服务器列表支持表格/卡片双视图，支持标签筛选和批量 SSH 测试
- 自动标签：根据 IP 检测结果自动标注（数据中心/住宅 IP、流媒体解锁等）
- Agent 一键安装与远程自更新

### 节点部署
- 支持协议预设一键部署，无需手动填写参数
- 部署/删除过程 SSE 实时终端输出
- 节点连通性测试（Xray E2E 端到端验证），支持批量测试
- 流量统计（上传/下载累计）
- 节点启用/禁用开关

### 支持的协议预设

| 预设 | 实现 | 传输层 | TLS | 说明 |
|------|------|--------|-----|------|
| VLESS + REALITY | Xray | TCP | REALITY | 裸 IP 直连，抗识别最强，首选方案 |
| VLESS + WS + TLS | Xray | WebSocket | TLS | 经 Cloudflare CDN 中转，IP 被封时的保底方案 |
| VLESS + TCP + TLS | Xray | TCP | TLS | 直连真实 TLS，兼容 Quantumult X 等客户端 |
| Hysteria2 | sing-box | QUIC | TLS（自签） | 基于 UDP，速度极快 |
| VMess + TCP | Xray | TCP | 无 | 兼容性最广的兜底方案，适合老旧客户端 |

### 外部节点导入
- 支持粘贴 URI（vmess:// vless:// ss:// trojan:// hysteria2://）
- 支持 Base64 编码的订阅内容
- 支持订阅链接（https://...）自动拉取解析
- 导入后可测试连通性、加入订阅统一管理

### 订阅管理
- 生成三种格式：V2Ray Base64、Clash YAML、Sing-box JSON
- 托管节点与外部节点可混合加入同一订阅
- 节点列表中以"托管"/"外部"标签区分来源
- 支持刷新订阅链接（重新生成 token）
- 导出弹窗含链接复制 + QR 码

### 订阅分享
- ADMIN/OPERATOR 可将订阅分享给 VIEWER 用户
- 每个分享关系生成独立 shareToken
- VIEWER 通过专属链接获取订阅内容（只读）

### IP 检测与路由诊断
- IP 基础信息：类型（住宅/数据中心）、ASN、运营商、地区
- 流媒体解锁检测：Netflix、Disney+、YouTube、Hulu、Bilibili
- AI 服务可用性：OpenAI、Claude、Gemini
- 可达性检测
- 路由测试：去程（面板端 itdog/chinaz API）+ 回程（Agent 测 9 个国内 ISP 节点）
- 测试结果矩阵展示，延迟按颜色分级

### Agent 系统
- 轻量 Go 二进制，以 systemd 服务运行在被管理服务器上
- 定期心跳上报：CPU、内存、磁盘、网络指标
- 执行流媒体/AI 服务检测
- 执行回程路由测试（ICMP/TCP 到 3 运营商 x 3 城市 = 9 节点）
- 支持面板触发远程自更新，自动安装 nexttrace

### 多租户与权限
- 三级角色：ADMIN > OPERATOR > VIEWER
- ADMIN：全局管理（用户、邀请码、所有资源）
- OPERATOR：管理自己的服务器、节点、订阅
- VIEWER：查看被分享的订阅，通过专属链接获取订阅内容
- 资源按 userId 隔离，服务层强制所有权校验

### 审计日志
- 所有关键操作自动记录（创建、更新、删除、部署、登录等）
- 支持按操作类型筛选
- 可展开查看变更 diff 和关联的部署日志
- correlationId 将审计记录与 SSH 终端输出关联

### 服务器推荐
- 管理员配置推荐分类和服务商（名称、价格、地区、购买链接）
- 服务商支持多分类归属
- OpenRouter AI 自动识别：粘贴服务商 URL 自动提取名称、价格、地区
- 按分类折叠展示，主题色卡片网格

### 企业微信登录
- 扫码登录（桌面端）/ App 跳转授权（移动端）
- 首次登录自动创建 OPERATOR 账号，免邀请码
- 已有账号可绑定/解绑企业微信
- 管理后台配置企业 ID、应用 ID、密钥，支持 API 代理

### 安全
- JWT 认证 + Token 吊销机制
- AES-256-GCM 加密存储 SSH 凭证、节点密码、API Token
- SSH 凭证销毁/恢复：用户可主动销毁服务器 SSH 凭证，缩小攻击面
- 登录速率限制（100 次/分钟）
- 账号锁定（5 次失败后锁定 15 分钟）
- X-Forwarded-For 真实 IP 记录

### 其他功能
- Cloudflare DNS 集成（VLESS+WS+TLS 节点自动创建/清理 DNS 记录）
- 邀请码注册（管理员生成，支持自定义码和使用次数限制）
- 用户管理（角色分配、批量操作）
- 新用户欢迎引导（WelcomeModal → 添加服务器 → 自动打开 Agent 安装）
- 全页面响应式适配（移动端卡片布局、平板表格优化、全屏部署弹窗）

## 一键安装

**系统要求：** Ubuntu 22.04 / 24.04 或 Debian 12，root 权限，1GB+ 内存

```bash
bash <(curl -sL https://raw.githubusercontent.com/tripplemay/nextpanel/main/scripts/install.sh)
```

安装脚本将引导你完成：
1. 选择访问方式（域名自动配置 HTTPS，或纯 IP 的 HTTP 访问）
2. 设置管理员账号和密码
3. 自动安装所有依赖（Node.js、PostgreSQL、Nginx、PM2、Xray、sing-box）

安装耗时约 5-10 分钟，取决于服务器配置和网络速度。

## 面板管理

安装完成后，使用 `nextpanel` 命令行工具管理面板：

```bash
nextpanel status              # 查看服务状态和健康检查
nextpanel update              # 更新到最新版本（自动备份数据库）
nextpanel backup              # 手动备份数据库（自动保留最近 5 份）
nextpanel restore <文件>       # 从备份恢复数据库
nextpanel domain set <域名>    # 绑定域名并自动申请 SSL 证书
nextpanel fix-nginx           # 修复 Nginx 配置（与其他站点共存）
nextpanel logs [server|web]   # 查看服务日志
nextpanel uninstall           # 卸载 NextPanel
```

### 后续绑定域名

安装时如果选择了纯 IP 模式，后续随时可以绑定域名：

```bash
nextpanel domain set panel.example.com
```

脚本会自动验证 DNS 解析、配置 Nginx、申请 Let's Encrypt 证书并启用自动续期。

## 技术栈

| 组件 | 技术 |
|------|------|
| 后端 | NestJS 10 (TypeScript) |
| 前端 | Next.js 15 App Router (React 19, Ant Design 5) |
| 数据库 | PostgreSQL 16 + Prisma ORM |
| Agent | Go (systemd 服务) |
| 进程管理 | PM2 |
| 反向代理 | Nginx + Certbot |
| 状态管理 | Zustand + TanStack Query |
| 加密 | AES-256-GCM |

## 系统架构

```
浏览器  -->  Nginx (80/443)
               |
               +-- /api/*  -->  NestJS 后端 (3001)  -->  PostgreSQL
               |
               +-- /*      -->  Next.js 前端 (3400)

被管理服务器  -->  Agent (心跳 + 指标上报)  -->  后端 API
```

## 项目结构

```
nextpanel/
  apps/
    server/           # NestJS 后端（17 个功能模块）
    web/              # Next.js 前端（14 个页面）
    agent/            # Go Agent
  packages/
    shared/           # 共享 TypeScript 枚举和类型
  scripts/
    install.sh        # 一键安装脚本
    nextpanel         # CLI 管理工具
    nginx/            # Nginx 配置模板
```

### 后端模块

Auth, Servers, Nodes, ExternalNodes, Subscriptions, IpCheck, Metrics, Agent, Audit, OperationLog, Cloudflare, Rules, InviteCodes, Users, WxWork, OpenRouter, Recommends

### 前端页面

| 路由 | 功能 |
|------|------|
| `/servers` | 服务器列表（表格/卡片切换） |
| `/servers/[id]` | 服务器详情（IP 检测、路由测试） |
| `/nodes` | 节点管理（按服务器分组，部署/测试/日志） |
| `/external-nodes` | 外部节点（导入/测试/删除） |
| `/subscriptions` | 订阅管理（创建/编辑/导出/分享） |
| `/audit-logs` | 审计日志（筛选/展开详情） |
| `/recommends` | 服务器推荐（按分类展示） |
| `/settings/cloudflare` | Cloudflare DNS 配置 |
| `/settings/wxwork` | 企业微信登录配置 |
| `/settings/openrouter` | OpenRouter AI 配置 |
| `/settings/recommends` | 服务器推荐管理 |
| `/settings/account` | 账户安全（修改密码、凭证管理） |
| `/users` | 用户管理（仅管理员） |
| `/invite-codes` | 邀请码管理（仅管理员） |

## 环境变量

**后端** (`apps/server/.env`)：

| 变量 | 说明 |
|------|------|
| `DATABASE_URL` | PostgreSQL 连接字符串 |
| `JWT_SECRET` | 64 位十六进制（`openssl rand -hex 32`） |
| `ENCRYPTION_KEY` | 64 位十六进制，AES-256-GCM 加密密钥 |
| `PANEL_URL` | 面板公网地址 |
| `ALLOWED_ORIGIN` | CORS 允许来源 |
| `GITHUB_REPO` | Agent 发布的 GitHub 仓库路径 |
| `GFW_CHECK_FUNCTION_URL` | 可达性检测函数地址（可选，见下方说明） |
| `GFW_CHECK_FUNCTION_TOKEN` | 可达性检测函数认证 Token（可选） |

**前端** (`apps/web/.env.local`)：

| 变量 | 说明 |
|------|------|
| `API_URL` | 后端 API 地址（默认 `http://localhost:3001`） |

## 可达性检测（可选）

IP 检测中的大部分功能（地理位置、流媒体解锁、AI 服务可用性、回程路由测试）安装后即可使用，无需额外配置。

**可达性检测**是唯一需要额外配置的可选功能。该功能通过部署在中国大陆的 Serverless 函数，从国内测试目标服务器 IP 是否可达。不配置此功能不影响其他检测。

### 工作原理

1. 面板向你部署的 Serverless 函数发送 HTTP POST 请求，包含 `{ "ip": "1.2.3.4", "port": 443 }`
2. 函数从中国大陆网络尝试连接目标 IP 和端口
3. 返回 `{ "reachable": true/false, "latency": 150 }`
4. 面板每 6 小时自动对所有服务器执行一次检测

### 配置方式

1. 在中国大陆云平台（腾讯云 SCF、阿里云函数计算、AWS Lambda 中国区等）部署一个 Serverless 函数，实现上述接口
2. 在面板服务器的 `.env` 中添加：

```bash
# 编辑 /opt/apps/nextpanel/apps/server/.env
GFW_CHECK_FUNCTION_URL=https://your-function-url.com/gfw-check
GFW_CHECK_FUNCTION_TOKEN=your-optional-bearer-token    # 可选，用于函数认证
```

3. 重启后端服务：

```bash
pm2 restart nextpanel-server
```

### 函数接口规范

**请求**：`POST` + `Content-Type: application/json`

```json
{ "ip": "1.2.3.4", "port": 443 }
```

**响应**：

```json
{ "reachable": true, "latency": 150 }
```

如配置了 `GFW_CHECK_FUNCTION_TOKEN`，请求会附带 `Authorization: Bearer <token>` 头。

## 本地开发

```bash
# 前置要求：Node.js 20+, pnpm 9+, PostgreSQL

git clone https://github.com/tripplemay/nextpanel.git
cd nextpanel
pnpm install

# 配置环境变量
cp apps/server/.env.example apps/server/.env
# 编辑 .env 填写数据库连接和密钥

# 启动开发服务
pnpm dev    # 后端 (3001) + 前端 (3400) 并行启动

# 其他命令
pnpm build                          # 生产构建
pnpm lint                           # 代码检查
cd apps/server && pnpm test         # 运行测试
cd apps/server && pnpm test:cov     # 测试覆盖率
```

## License

MIT
