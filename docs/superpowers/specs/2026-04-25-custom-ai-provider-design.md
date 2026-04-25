# 自定义 AI Provider 支持

**Status:** 设计已批准,待实施
**Author:** 与用户协作 brainstorming
**Date:** 2026-04-25
**Branch:** `feature/custom-ai-provider`
**Implementation path:** 路径 1(轻量改造)

## 背景

当前 NextPanel 的 AI 集成模块([apps/server/src/openrouter/](../../../apps/server/src/openrouter/),共 318 行)硬编码了 3 处 `https://openrouter.ai/api/v1/...`,只能通过 OpenRouter 调 LLM。AI 在 NextPanel 中目前只服务一个场景:在「服务器」页面让用户粘贴 VPS 服务商的 URL 时,调 LLM 解析 HTML 并提取 `{name, price, regions}`。

用户需求:
- 想用国内大模型(尤其 **MiniMax**)替代 OpenRouter,节省成本 + 国内访问稳定
- 不影响生产环境(`https://pomeloagi.com`)正在跑的服务
- 同时保留 OpenRouter 作为可选项,以便随时切回去

## Goals

1. 用户可以在设置页选择「Provider」(OpenRouter / OpenAI / DeepSeek / MiniMax / Kimi / 智谱 / 通义 / 自定义)
2. 选择预设时自动填充 `baseURL`,选择「自定义」时允许手填 URL
3. 现有 OpenRouter 配置在迁移后**行为完全不变**
4. AI 提取 VPS 服务商信息的功能在 MiniMax(及其他 OpenAI 兼容 provider)上工作

## Non-Goals(本次不做)

- 不支持 Anthropic 原生 API、Gemini 原生 API 等**协议不一致**的 provider(用 LiteLLM 之类代理可绕过)
- 不支持 MiniMax 旧版 `chatcompletion_pro` API(只支持 OpenAI 兼容的新版 `/v1/chat/completions`)
- 不支持同时配置多套 provider 自由切换(只有一套 active 配置)
- 不重命名模块或 API 路由(保留 `openrouter` 字面量,以最小化 diff)
- 不引入 `AIProvider` 适配器接口或多态(过度设计;只有一处 consumer)

## 实现方案

### 1. 数据模型变更

`apps/server/prisma/schema.prisma`,在 `OpenRouterSetting` 加一列 `baseURL`:

```prisma
model OpenRouterSetting {
  id         String   @id @default(cuid())
  apiKeyEnc  String
  baseURL    String   @default("https://openrouter.ai/api/v1")  // 新增
  model      String   @default("anthropic/claude-sonnet-4")
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
}
```

迁移 SQL(`{TIMESTAMP}` 由 `prisma migrate dev` 生成,如 `20260425143012`):

```sql
-- File: apps/server/prisma/migrations/{TIMESTAMP}_add_baseurl_to_openrouter/migration.sql
ALTER TABLE "OpenRouterSetting"
ADD COLUMN "baseURL" TEXT NOT NULL DEFAULT 'https://openrouter.ai/api/v1';
```

Postgres `ALTER TABLE ADD COLUMN ... DEFAULT` 是即时操作(无需重写表),无锁、无停机。

### 2. Provider 预设清单

新建 `apps/web/src/lib/ai-providers.ts`:

```typescript
export interface AIProviderPreset {
  id: string;          // 内部标识
  label: string;       // UI 显示名
  baseURL: string;     // OpenAI 兼容端点
  defaultModel: string;
}

export const AI_PROVIDER_PRESETS: AIProviderPreset[] = [
  { id: 'openrouter', label: 'OpenRouter', baseURL: 'https://openrouter.ai/api/v1', defaultModel: 'anthropic/claude-sonnet-4' },
  { id: 'openai',     label: 'OpenAI',     baseURL: 'https://api.openai.com/v1',    defaultModel: 'gpt-4o-mini' },
  { id: 'deepseek',   label: 'DeepSeek',   baseURL: 'https://api.deepseek.com/v1',  defaultModel: 'deepseek-chat' },
  { id: 'minimax',    label: 'MiniMax',    baseURL: 'https://api.minimax.chat/v1',  defaultModel: 'MiniMax-Text-01' },
  { id: 'moonshot',   label: 'Kimi (Moonshot)', baseURL: 'https://api.moonshot.cn/v1', defaultModel: 'moonshot-v1-8k' },
  { id: 'zhipu',      label: '智谱 GLM',   baseURL: 'https://open.bigmodel.cn/api/paas/v4', defaultModel: 'glm-4-flash' },
  { id: 'qwen',       label: '通义千问',   baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', defaultModel: 'qwen-plus' },
  { id: 'custom',     label: '自定义',     baseURL: '',                              defaultModel: '' },
];
```

### 3. 后端改动

#### 3.1 `apps/server/src/openrouter/openrouter.service.ts`

3 处硬编码 URL 改为读取 config:

```typescript
// 旧
const res = await fetch('https://openrouter.ai/api/v1/models', { ... });

// 新
const res = await fetch(`${config.baseURL}/models`, { ... });
```

3 处分别在 `listModels()`(line 21)、`testConnection()`(line 50)、`extractFromUrl()`(line 124)。

#### 3.2 `apps/server/src/openrouter/openrouter-settings.service.ts`

`set()` / `get()` / `getDecrypted()` 三个方法的 select / data 字段加上 `baseURL`。

#### 3.3 `apps/server/src/openrouter/dto/`

`UpdateOpenRouterSettingsDto` 加字段:

```typescript
@ApiPropertyOptional()
@IsString()
@IsOptional()
@IsUrl({ require_tld: false, require_protocol: true })
baseURL?: string;
```

`require_tld: false` 是为了支持本地 Ollama 等 `http://localhost:11434` 形式的 URL。

#### 3.4 不变的部分

- API 路由 `/api/openrouter/*` 完全不变
- 加密逻辑(`apiKeyEnc`)不变
- 模块文件夹名 `openrouter/` 不变
- AuditLog 中的 `resource` 名不变

### 4. 前端改动

`apps/web/src/app/(dashboard)/settings/openrouter/page.tsx`:

1. 在「API Key」字段**之上**加两个字段:
   - **「提供商」** AntD `Select`,options 来自 `AI_PROVIDER_PRESETS`
   - **「Base URL」** `Input`,只读(选预设时)/ 可编辑(选「自定义」时)
2. 切换 provider 时,`onChange` 回调:
   - 把对应预设的 `baseURL` 写入 form
   - 把对应预设的 `defaultModel` 写入 form(仅当当前 model 字段为空或为旧 provider 默认值)
3. 「模型」字段从 `Select` 改为 `AutoComplete`,支持手输 + 下拉选项
4. 「列出模型」按钮:对不支持 `/v1/models` 的 provider 会失败,UI 友好提示「该提供商不支持自动列出,请手填模型名」,不阻塞使用
5. 「测试连接」按钮逻辑不变(后端会用新的 baseURL)

### 5. 迁移与回滚

#### 部署顺序

```bash
# 1. 在生产服务器上
git fetch origin
git checkout feature/custom-ai-provider   # 本分支(暂不合 main)

# 2. 安装依赖(无新增依赖,但 prisma generate 需要重跑)
pnpm install
cd apps/server && pnpm exec prisma generate

# 3. 构建
cd /opt/apps/nextpanel
pnpm -r build

# 4. 数据库迁移
cd apps/server
pnpm exec prisma migrate deploy

# 5. 平滑重启
pm2 reload nextpanel-server nextpanel-web
```

#### 回滚预案

```bash
git checkout main
pnpm -r build
cd apps/server
pnpm exec prisma migrate resolve --rolled-back {TIMESTAMP}_add_baseurl_to_openrouter
# 注意:数据库的新列保留无害(代码不引用即可)
pm2 reload nextpanel-server nextpanel-web
```

#### 不影响现有服务的保证

- `ALTER TABLE ADD COLUMN ... DEFAULT` Postgres 即时执行,不锁表
- 新列默认值指向 OpenRouter,**已有那条配置行为零变化**
- 无新增依赖
- API 路由、加密字段、前端 query key 全部保持原名,无缓存失效问题
- PM2 reload 是平滑重启,中断 < 3 秒

### 6. 测试与验收

#### 6.1 单元测试

经过验证,`apps/server/src/openrouter/` 目录**当前没有任何 `.spec.ts` 文件**。本次迭代:

- **新建** `openrouter.service.spec.ts`:覆盖 3 个核心方法(`listModels`/`testConnection`/`extractFromUrl`)对 `baseURL` 的拼接与 mock fetch 调用断言
- **新建** `openrouter-settings.service.spec.ts`:覆盖 `set`/`get`/`getDecrypted` 三个方法对 `baseURL` 字段的读写

#### 6.2 手动验收清单

- [ ] 升级前 OpenRouter 配置,升级后「测试连接」依然 OK
- [ ] 设置页切到 MiniMax 预设,baseURL 自动填 `https://api.minimax.chat/v1`,model 自动填 `MiniMax-Text-01`
- [ ] 填写 MiniMax API Key,「测试连接」OK
- [ ] 在「服务器」页用 URL 自动识别 VPS 服务商(此功能调用 `extractFromUrl`),MiniMax 能成功提取 `{name, price, regions}`
- [ ] 切到「自定义」预设,手填一个无效 URL(如 `not-a-url`),前端校验拦截
- [ ] 切到「自定义」预设,手填 `http://localhost:11434/v1`(假设本地 Ollama),`@IsUrl({ require_tld: false })` 通过
- [ ] 切回 OpenRouter,功能恢复

#### 6.3 不做的测试

- 不做端到端自动化测试(代码量小,加自动化的边际收益低)
- 不做所有 8 个 provider 的全量验证(预设清单是数据,有问题改常量即可)

## 风险

| 风险 | 严重度 | 缓解 |
|---|---|---|
| 部分 provider 不支持 `/v1/models` 列表 | 低 | UI 友好降级,允许手填 |
| 用户填错 baseURL(漏 `/v1`) | 低 | UI 注释提示;「测试连接」会失败给出明确错误 |
| Prisma 迁移在生产 DB 上失败 | 极低 | `ALTER TABLE ADD COLUMN ... DEFAULT` 是 Postgres 标准操作;若失败 DB 状态不变,可重试 |
| 用户当前 OpenRouter 配置丢失 | 极低 | 新列有默认值,旧行通过 backfill 自动有效;`apiKeyEnc` 字段未触碰 |
| 前端缓存 stale 导致刷新后看不到新 UI | 低 | Next.js 生产构建时静态资源带 hash;CDN(Cloudflare)按需 purge 即可 |

## 决策记录

- **不重命名模块** — 因为只有一个 consumer,代码量 318 行,重命名是为重命名而重命名,徒增 merge conflict 风险
- **不做适配器抽象** — YAGNI;只有一处用 AI,且都是 OpenAI 兼容协议
- **不存多套 provider 配置** — 用户当前没有"频繁切换"的场景,单条记录足够;以后真要多个,加一个 `name` 字段 + 列表 API 即可
- **MiniMax 选新版 OpenAI 兼容 API** — 旧版 `chatcompletion_pro` 的功能优势(角色扮演、语音)在 NextPanel 的"解析 HTML 提取 JSON"场景用不上
- **预设清单写在前端常量** — 数据少且固定,无需做后端 API/DB;以后想加 provider 改一个文件即可

## 参考

- 相关代码:
  - [openrouter.service.ts](../../../apps/server/src/openrouter/openrouter.service.ts)
  - [openrouter-settings.service.ts](../../../apps/server/src/openrouter/openrouter-settings.service.ts)
  - [openrouter.controller.ts](../../../apps/server/src/openrouter/openrouter.controller.ts)
  - [settings/openrouter/page.tsx](../../../apps/web/src/app/(dashboard)/settings/openrouter/page.tsx)
- Prisma schema: [schema.prisma](../../../apps/server/prisma/schema.prisma)
- OpenRouter 集成数据库表: `OpenRouterSetting`
