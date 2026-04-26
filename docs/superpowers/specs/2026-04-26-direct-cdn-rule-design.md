# Steam-direct CDN Rule Set 设计文档

**Status:** 设计已批准,待实施
**Date:** 2026-04-26
**Branch:** `feature/direct-cdn-rule`(基于 `feature/custom-ai-provider`)
**Implementation path:** 小手术(在现有规则结构上加 1 条 RULE-SET + 1 个内联静态规则集)

## 背景

NextPanel 当前订阅生成的 Clash YAML 规则(在 [uri-builder.ts:730](../../../apps/server/src/subscriptions/uri-builder.ts) 的 `buildClashSubscription`)对 Steam 类有 China CDN 的服务**没有强制直连**:

```
- RULE-SET,reject,REJECT
- RULE-SET,netflix,🎬 流媒体
- RULE-SET,youtube,🎬 流媒体
- RULE-SET,apple,🍎 Apple
- RULE-SET,microsoft,🪟 Microsoft
- RULE-SET,telegramcidr,📱 Telegram
- RULE-SET,openai,🤖 AI 服务
- RULE-SET,proxy,🚀 节点选择       ← 此处 Steam 域名可能误命中
- RULE-SET,direct,DIRECT             ← 依赖 Loyalsoldier 上游列表是否含 Steam
- RULE-SET,cncidr,DIRECT
- GEOIP,LAN,DIRECT
- GEOIP,CN,DIRECT
- MATCH,🐟 漏网之鱼
```

用户(OpenClash + mihomo)反馈:Steam 商店和下载流量在国内有 CDN,但当前规则不可靠地命中 `direct` 集合,部分场景被 `proxy` 集合误吃,走代理白白费流量且变慢。

## Goals

1. 新建一个**面板自管的规则集** `direct-cdn`,内容硬编码 4 个 Steam 商店/下载相关域名后缀
2. 在 Clash YAML 输出的 `rules` 段插入一条 `RULE-SET,direct-cdn,DIRECT`,**位置必须在 `proxy` 规则之前**,确保命中即直连
3. 后端 `/api/rules/direct-cdn` 端点正常响应该规则集内容(yaml domain 格式)
4. 现有订阅链接 URL **不变**,token 不变,用户客户端只需触发一次更新订阅即可拿到新规则
5. 现有 prod 上正在运行的 12 个 commit 的 ai-provider 功能完全保留(本迭代基于其分支)

## Non-Goals(本次不做)

- 不动 `buildFullSingboxConfig`(完整 sing-box JSON 输出)— 用户用 OpenClash,不影响
- 不动 `buildHomeProxyConfig`(OpenWrt HomeProxy)— 那是 sing-box 系
- 不为 Steam Community(`steamcommunity.com`)做特殊规则 — 此域名是不同主域名,`+.steampowered.com` 不会误命中,继续走代理(国内被墙时正确行为)
- 不引入 Battle.net / Epic / PSN 等其他 China CDN 服务 — 用户当前只要 Steam,YAGNI
- 不改 RULE_DEFS 拉取 24h 间隔机制 — 静态规则不需要刷新

## 实现方案

### 1. 后端类型扩展:RuleDef 支持静态内容

`apps/server/src/rules/rules.service.ts` 现有结构:

```typescript
interface RuleDef {
  url: string;
  behavior: 'domain' | 'ipcidr' | 'classical';
}
```

改为:

```typescript
interface RuleDef {
  url?: string;            // 联网拉取来源(原行为)
  staticContent?: string;  // 内联静态内容(新增,与 url 互斥)
  behavior: 'domain' | 'ipcidr' | 'classical';
}
```

`refreshOne()` 加分支:

```typescript
private async refreshOne(name: string) {
  const def = RULE_DEFS[name];
  // 静态规则:直接写 DB,不联网
  if (def.staticContent !== undefined) {
    await this.prisma.ruleCache.upsert({
      where: { name },
      create: { name, content: def.staticContent },
      update: { content: def.staticContent },
    });
    this.logger.debug(`Rule "${name}" set from static content (${def.staticContent.length} bytes)`);
    return;
  }
  // 原 fetch 逻辑(不动)
  if (!def.url) throw new Error(`Rule "${name}" has neither url nor staticContent`);
  // ... existing fetch + DB upsert ...
}
```

`getContent()` 不动(仍只查 DB)。

### 2. 后端:新增 direct-cdn 条目到 RULE_DEFS

```typescript
'direct-cdn': {
  behavior: 'domain',
  staticContent: [
    'payload:',
    "  - '+.steampowered.com'",
    "  - '+.steamcontent.com'",
    "  - '+.steamstatic.com'",
    "  - '+.steamserver.net'",
    '',
  ].join('\n'),
},
```

### 3. 订阅生成器更新

`apps/server/src/subscriptions/uri-builder.ts` 第 700-712 行:

```typescript
// 旧
const RULE_NAMES = ['reject', 'proxy', 'direct', 'cncidr', 'telegramcidr', 'netflix', 'youtube', 'apple', 'microsoft', 'openai'] as const;

const RULE_BEHAVIOR: Record<typeof RULE_NAMES[number], string> = {
  reject: 'domain', proxy: 'domain', direct: 'domain',
  cncidr: 'ipcidr', telegramcidr: 'ipcidr',
  netflix: 'classical', youtube: 'classical', apple: 'classical',
  microsoft: 'classical', openai: 'classical',
};

// 新
const RULE_NAMES = ['reject', 'proxy', 'direct', 'cncidr', 'telegramcidr', 'netflix', 'youtube', 'apple', 'microsoft', 'openai', 'direct-cdn'] as const;

const RULE_BEHAVIOR: Record<typeof RULE_NAMES[number], string> = {
  reject: 'domain', proxy: 'domain', direct: 'domain',
  cncidr: 'ipcidr', telegramcidr: 'ipcidr',
  netflix: 'classical', youtube: 'classical', apple: 'classical',
  microsoft: 'classical', openai: 'classical',
  'direct-cdn': 'domain',
};
```

第 879-893 行 `rulesSection`,在 `RULE-SET,proxy,...` 之前加 1 行:

```typescript
const rulesSection = [
  'rules:',
  '  - RULE-SET,reject,REJECT',
  '  - RULE-SET,netflix,🎬 流媒体',
  '  - RULE-SET,youtube,🎬 流媒体',
  '  - RULE-SET,apple,🍎 Apple',
  '  - RULE-SET,microsoft,🪟 Microsoft',
  '  - RULE-SET,telegramcidr,📱 Telegram',
  '  - RULE-SET,openai,🤖 AI 服务',
  '  - RULE-SET,direct-cdn,DIRECT',     // ← 新增
  '  - RULE-SET,proxy,🚀 节点选择',
  '  - RULE-SET,direct,DIRECT',
  '  - RULE-SET,cncidr,DIRECT',
  '  - GEOIP,LAN,DIRECT',
  '  - GEOIP,CN,DIRECT',
  '  - MATCH,🐟 漏网之鱼',
].join('\n');
```

### 4. 单元测试

#### 4.1 `apps/server/src/rules/rules.service.spec.ts`(已存在)

加 1 个测试用例:静态规则不发起 fetch,直接写 DB,getContent 返回原文。

#### 4.2 `apps/server/src/subscriptions/uri-builder.spec.ts`(已存在)

加 2 个测试用例:
- `buildClashSubscription` 输出包含 `RULE-SET,direct-cdn,DIRECT`
- 该规则在输出中的位置在 `RULE-SET,proxy,...` 之前(用 indexOf 比对)

## 部署与回滚

### 部署顺序

跟上次 ai-provider 一样的流程:

1. Staging 上完整跑一遍 + DB 迁移(本迭代**无 Prisma 迁移**)+ build + reload
2. 手动验收:订阅 URL 输出包含新规则,且在 OpenClash 上更新订阅后 Steam 商店流量走 DIRECT
3. Prod git fetch + checkout feature 分支 + build + reload(无迁移)

### 回滚预案

`git checkout feature/custom-ai-provider` + `pnpm -r build` + `pm2 reload` — 即回到上次 ai-provider HEAD,本次改动无影响,客户端继续用旧规则,无破坏。

### 不影响生产现有服务

- ✅ 不改 Subscription 表 / token / 任何 DB schema(无 Prisma 迁移)
- ✅ 不改任何节点、订阅、用户数据
- ✅ 现有客户端的旧 YAML 缓存继续生效,只有用户主动更新订阅才拿到新 YAML
- ✅ Prod 重启期 < 3 秒,标准 `pm2 reload` 平滑

## 风险

| 风险 | 严重度 | 缓解 |
|---|---|---|
| Steam 某些子域名走代理被认为 GFW 影响 | 低 | `+.steampowered.com` 不含 `steamcommunity.com`(不同主域),社区域名继续走代理是正确行为 |
| 用户的 OpenClash 没自动刷新订阅 | 低 | 文档说明手动点更新即可,旧缓存配置照常工作 |
| 新规则集列表内容有错别字 | 低 | 单元测试断言完整字面值;部署前在 staging 用 `curl` 直接打端点验证 |
| 后续想加更多 China-CDN 服务 | 低 | 静态内容,加几行就行,无需改架构 |

## 决策记录

- **静态内联而非外部 URL** — 仅 4 行内容,避免外部依赖,完全可控,且 24h 刷新调度对它无意义
- **位置在 `proxy` 之前而非最前** — 让 reject、netflix、apple 等更具体的规则先匹配,direct-cdn 处理会不会被 proxy 集合误吃这个特定问题
- **不为 `steamcommunity.com` 写显式规则** — 默认会落到 proxy 集合(Loyalsoldier 已含),走代理是正确行为
- **复用 `/api/rules/:name` 现有端点** — 不开新路由,RULE_DEFS 加一项即可
- **基于 `feature/custom-ai-provider` 分支** — 不能合 main,以上次 prod 状态为基线分支,后续每次迭代都从前一次的最新 HEAD 分出来

## 预计工作量

| 部分 | 文件 | 行数 |
|---|---|---|
| RuleDef 类型扩展 + refreshOne 分支 + direct-cdn 条目 | rules.service.ts | ~25 |
| RULE_NAMES + RULE_BEHAVIOR + rulesSection | uri-builder.ts | ~3 |
| rules.service.spec.ts 加 1 用例 | rules.service.spec.ts | ~25 |
| uri-builder.spec.ts 加 2 用例 | uri-builder.spec.ts | ~25 |
| 总 | | **~78 行** |

预计 1-1.5 小时:实现 30 分钟 + staging 30 分钟 + prod 30 分钟。
