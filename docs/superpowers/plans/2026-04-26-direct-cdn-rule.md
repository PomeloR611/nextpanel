# Direct-CDN Rule Set Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a panel-managed inline rule set `direct-cdn` containing 4 Steam Store/download domain suffixes; insert `RULE-SET,direct-cdn,DIRECT` into the Clash YAML output before the `proxy` rule so OpenClash users get reliable Steam direct routing.

**Architecture:** Extend `RuleDef` to support `staticContent` (inline) alongside `url` (remote fetch). Add `direct-cdn` entry with hardcoded Steam payload. Update `RULE_NAMES`, `RULE_BEHAVIOR`, and the rules-section assembly in `buildClashSubscription`. Tests assert correct ordering and content.

**Tech Stack:** NestJS 10 backend (modify 2 files), Jest unit tests (modify 1 + add to 1), no DB migration, no frontend changes, no new dependencies.

**Source spec:** [docs/superpowers/specs/2026-04-26-direct-cdn-rule-design.md](../specs/2026-04-26-direct-cdn-rule-design.md)

---

## ⚠️ EXECUTION CONTEXT (read first)

Same as previous iteration — all work runs against the staging server, NOT Windows local development.

| | |
|---|---|
| **Working directory** | `/opt/apps/nextpanel-staging/` on `156.245.145.112` |
| **Branch** | `feature/direct-cdn-rule` (already created from `feature/custom-ai-provider` HEAD `b02ba1d`) |
| **Database** | `nextpanel_staging` (NO migration in this iteration — pure code changes) |
| **PM2 processes** | `nextpanel-staging-server`, `nextpanel-staging-web` |
| **External URL** | https://staging.pomeloagi.com |
| **Staging admin** | admin / StAg1ngP@ssw0rd |
| **Subscription test** | Use any existing subscription on staging; refresh URL after deploy |

### How subagents must execute commands

Every shell command runs on the staging server via SSH:

```bash
SSHPASS='f335VTHWGOBper' SSH_ASKPASS=/tmp/np/askpass.sh SSH_ASKPASS_REQUIRE=force \
  ssh -o StrictHostKeyChecking=accept-new root@156.245.145.112 \
    "cd /opt/apps/nextpanel-staging && <COMMAND>"
```

### Git identity

```bash
git -c user.email="henianren@gmail.com" -c user.name="henianren" commit -m "..."
```

**DO NOT TOUCH** `/opt/apps/nextpanel/` (production) until Task 4.

---

## Prerequisites

- [x] Branch `feature/direct-cdn-rule` exists on staging at HEAD `b5ad682` (spec commit)
- [x] Staging environment is running with PM2 — verify with: `ssh ... "pm2 list | grep staging"`
- [x] Latest dependencies installed (no new deps in this iteration)

---

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `apps/server/src/rules/rules.service.ts` | Modify | Extend `RuleDef` type; handle staticContent in `refreshOne`; add `direct-cdn` entry |
| `apps/server/src/rules/rules.service.spec.ts` | Modify | Update existing fetch-count assertions; add static rule test |
| `apps/server/src/subscriptions/uri-builder.ts` | Modify | Add `'direct-cdn'` to `RULE_NAMES` and `RULE_BEHAVIOR`; insert rule line in `rulesSection` |
| `apps/server/src/subscriptions/uri-builder.spec.ts` | Modify | Add tests asserting `direct-cdn` appears in Clash YAML output before `proxy` |

4 tasks total. Estimated 1-1.5 hours wall time.

---

## Task 1: Extend RulesService to support inline static rules

**Files:**
- Modify: `apps/server/src/rules/rules.service.ts`
- Modify: `apps/server/src/rules/rules.service.spec.ts`

This is the core mechanism. We extend `RuleDef` to allow `staticContent` (inline) as an alternative to `url` (remote fetch), then add the `direct-cdn` entry.

- [ ] **Step 1.1: Write failing tests for the new static rule behavior**

Open `apps/server/src/rules/rules.service.spec.ts`. Replace the existing `describe('refreshAll')` block (currently lines 53-78) with this expanded version that accommodates the new static rule:

```typescript
  describe('refreshAll', () => {
    // Helper: count dynamic (URL-based) and static rules
    const dynamicCount = Object.values(RULE_DEFS).filter((d) => d.url !== undefined).length;
    const staticCount = Object.values(RULE_DEFS).filter((d) => d.staticContent !== undefined).length;
    const totalCount = Object.keys(RULE_DEFS).length;

    it('fetches all dynamic rules and upserts every rule (dynamic + static)', async () => {
      await svc.refreshAll();

      // Only dynamic rules trigger fetch
      expect(global.fetch).toHaveBeenCalledTimes(dynamicCount);
      // All rules end up in DB (static rules upsert without fetching)
      expect(mockPrisma.ruleCache.upsert).toHaveBeenCalledTimes(totalCount);
    });

    it('continues refreshing other rules when one fetch fails', async () => {
      (global.fetch as jest.Mock)
        .mockRejectedValueOnce(new Error('network error'))
        .mockResolvedValue({ ok: true, text: jest.fn().mockResolvedValue('content') });

      await svc.refreshAll(); // should not throw

      // Total upserts = (dynamicCount - 1 failed) + staticCount
      expect(mockPrisma.ruleCache.upsert).toHaveBeenCalledTimes(dynamicCount - 1 + staticCount);
    });

    it('handles non-ok HTTP responses gracefully (only static rules survive)', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({ ok: false, status: 404 });

      await svc.refreshAll(); // should not throw
      // Only static rules upserted; all dynamic rules failed
      expect(mockPrisma.ruleCache.upsert).toHaveBeenCalledTimes(staticCount);
    });

    it('uses staticContent for inline rules without making a fetch call', async () => {
      // Find any static rule in RULE_DEFS to verify behavior
      const staticEntry = Object.entries(RULE_DEFS).find(([, d]) => d.staticContent !== undefined);
      expect(staticEntry).toBeDefined(); // sanity check: at least one static rule exists
      const [name, def] = staticEntry!;

      await svc.refreshAll();

      // Verify the static rule was upserted with its exact staticContent
      expect(mockPrisma.ruleCache.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { name },
          create: { name, content: def.staticContent },
          update: { content: def.staticContent },
        }),
      );
    });

    it('direct-cdn rule contains the 4 Steam domain suffixes', () => {
      const directCdn = RULE_DEFS['direct-cdn'];
      expect(directCdn).toBeDefined();
      expect(directCdn.behavior).toBe('domain');
      expect(directCdn.staticContent).toBeDefined();
      expect(directCdn.url).toBeUndefined();

      // Verify the 4 Steam domains are present
      expect(directCdn.staticContent).toContain("'+.steampowered.com'");
      expect(directCdn.staticContent).toContain("'+.steamcontent.com'");
      expect(directCdn.staticContent).toContain("'+.steamstatic.com'");
      expect(directCdn.staticContent).toContain("'+.steamserver.net'");
      expect(directCdn.staticContent).toMatch(/^payload:\n/);
    });
  });
```

- [ ] **Step 1.2: Run tests to verify they FAIL**

```bash
cd /opt/apps/nextpanel-staging/apps/server
pnpm test --testPathPatterns=rules.service.spec
```

Expected: failures because:
1. `RULE_DEFS['direct-cdn']` is undefined
2. `RuleDef` type doesn't have `staticContent`
3. `refreshOne` only takes the fetch path, never the static path

If tests pass, STOP and report `BLOCKED`.

- [ ] **Step 1.3: Update `rules.service.ts` — extend RuleDef, add direct-cdn, handle staticContent**

Open `apps/server/src/rules/rules.service.ts` and apply these changes:

**Edit 1**: Replace the `RuleDef` interface (lines 5-9):

```typescript
interface RuleDef {
  /** Remote URL to fetch the rule list from. Mutually exclusive with staticContent. */
  url?: string;
  /** Inline rule list content. Mutually exclusive with url. Used for hardcoded rules. */
  staticContent?: string;
  /** Clash rule-provider behavior type */
  behavior: 'domain' | 'ipcidr' | 'classical';
}
```

**Edit 2**: Add the `direct-cdn` entry to `RULE_DEFS` (after the `openai` entry, before the closing `};`):

Find this section:
```typescript
  openai: {
    url: 'https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/OpenAI/OpenAI.yaml',
    behavior: 'classical',
  },
};
```

Replace with:
```typescript
  openai: {
    url: 'https://raw.githubusercontent.com/blackmatrix7/ios_rule_script/master/rule/Clash/OpenAI/OpenAI.yaml',
    behavior: 'classical',
  },
  // ── Panel-managed (inline static content, no remote fetch) ─────────────────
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
};
```

**Edit 3**: Update `refreshOne()` to handle static content (currently lines 76-91):

Find:
```typescript
  private async refreshOne(name: string) {
    const def = RULE_DEFS[name];
    try {
      const res = await fetch(def.url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const content = await res.text();
      await this.prisma.ruleCache.upsert({
        where: { name },
        create: { name, content },
        update: { content },
      });
      this.logger.debug(`Rule "${name}" updated (${content.length} bytes)`);
    } catch (err) {
      this.logger.warn(`Failed to refresh rule "${name}": ${(err as Error).message}`);
    }
  }
```

Replace with:
```typescript
  private async refreshOne(name: string) {
    const def = RULE_DEFS[name];
    // Static rule: write content directly, no network fetch.
    if (def.staticContent !== undefined) {
      await this.prisma.ruleCache.upsert({
        where: { name },
        create: { name, content: def.staticContent },
        update: { content: def.staticContent },
      });
      this.logger.debug(`Rule "${name}" set from static content (${def.staticContent.length} bytes)`);
      return;
    }
    // Dynamic rule: fetch from remote URL.
    if (!def.url) {
      this.logger.warn(`Rule "${name}" has neither url nor staticContent; skipping`);
      return;
    }
    try {
      const res = await fetch(def.url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const content = await res.text();
      await this.prisma.ruleCache.upsert({
        where: { name },
        create: { name, content },
        update: { content },
      });
      this.logger.debug(`Rule "${name}" updated (${content.length} bytes)`);
    } catch (err) {
      this.logger.warn(`Failed to refresh rule "${name}": ${(err as Error).message}`);
    }
  }
```

- [ ] **Step 1.4: Run tests to verify they PASS**

```bash
cd /opt/apps/nextpanel-staging/apps/server
pnpm test --testPathPatterns=rules.service.spec
```

Expected: all tests pass (the original 3 `getContent` tests + 5 `refreshAll` tests = 8 total).

- [ ] **Step 1.5: Run full server suite to confirm no regressions**

```bash
cd /opt/apps/nextpanel-staging/apps/server
pnpm test
```

Expected: same pre-existing failures as before (3 unrelated suites — subscriptions/agent/metrics — pre-existing) and ALL OTHER suites pass. The number of passing tests should INCREASE by exactly 2 (the two new `it` blocks added in Step 1.1: `uses staticContent...` and `direct-cdn rule contains...`).

- [ ] **Step 1.6: Verify the static rule actually works against the running staging service**

After tests pass, the in-memory code is good but staging PM2 still runs the old build. Build + reload server only (web doesn't need it for this task):

```bash
cd /opt/apps/nextpanel-staging/apps/server
rm -rf dist tsconfig.tsbuildinfo
NODE_OPTIONS='--max-old-space-size=1500' pnpm build 2>&1 | tail -3
ls -la dist/main.js
pm2 reload nextpanel-staging-server
sleep 8
```

Then hit the endpoint:

```bash
curl -s http://127.0.0.1:3011/api/rules/direct-cdn
```

Expected output (verbatim):
```
payload:
  - '+.steampowered.com'
  - '+.steamcontent.com'
  - '+.steamstatic.com'
  - '+.steamserver.net'
```

If the body is empty or 404, the static-content branch wasn't applied during onModuleInit. STOP and check pm2 logs.

- [ ] **Step 1.7: Commit**

```bash
cd /opt/apps/nextpanel-staging
git add apps/server/src/rules/rules.service.ts apps/server/src/rules/rules.service.spec.ts
git -c user.email="henianren@gmail.com" -c user.name="henianren" commit -m "feat(direct-cdn): add inline static rule support + direct-cdn rule set

Extends RuleDef to support staticContent alongside the existing url field.
The new direct-cdn rule contains 4 Steam Store/download domain suffixes
(steampowered.com, steamcontent.com, steamstatic.com, steamserver.net).
No remote fetch — content is hardcoded in the panel.

Updates 3 existing refreshAll tests for the new dynamic/static distinction
and adds 2 new tests covering static behavior + direct-cdn content.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
git log --oneline -3
```

---

## Task 2: Wire `direct-cdn` into Clash subscription output

**Files:**
- Modify: `apps/server/src/subscriptions/uri-builder.ts`
- Modify: `apps/server/src/subscriptions/uri-builder.spec.ts`

This task makes `buildClashSubscription` emit the rule provider definition AND the rule line.

- [ ] **Step 2.1: Write failing tests for buildClashSubscription's direct-cdn output**

Open `apps/server/src/subscriptions/uri-builder.spec.ts`. At line 1, change the import from:

```typescript
import { buildShareUri, buildClashProxy, buildSingboxOutbound } from './uri-builder';
```

to:

```typescript
import { buildShareUri, buildClashProxy, buildSingboxOutbound, buildClashSubscription } from './uri-builder';
```

Then **append** this new `describe` block at the END of the file (after the last existing `describe` closes — currently around line 198):

```typescript
describe('buildClashSubscription – direct-cdn rule integration', () => {
  // Minimal node fixture; we only care about the rules section here
  const minimalNode = {
    id: 'n1',
    name: 'TestNode',
    serverIp: '1.2.3.4',
    listenPort: 443,
    protocol: 'VLESS',
    transport: 'TCP',
    tls: 'REALITY',
    sni: 'www.google.com',
    realityPubkey: 'aaaa',
    realityShortId: '01',
    realityFingerprint: 'chrome',
    flow: 'xtls-rprx-vision',
    credentials: { uuid: '11111111-1111-1111-1111-111111111111' },
    countryCode: 'SG',
    chainEnabled: false,
  };

  const yaml = buildClashSubscription([minimalNode as never], 'https://panel.example.com');

  it('declares a direct-cdn rule provider with behavior=domain', () => {
    expect(yaml).toContain('  direct-cdn:');
    // The block following 'direct-cdn:' must include behavior=domain and the panel URL
    const idx = yaml.indexOf('  direct-cdn:');
    const block = yaml.slice(idx, idx + 200);
    expect(block).toContain('behavior: domain');
    expect(block).toContain('url: "https://panel.example.com/api/rules/direct-cdn"');
  });

  it('emits a RULE-SET,direct-cdn,DIRECT line in the rules section', () => {
    expect(yaml).toContain('  - RULE-SET,direct-cdn,DIRECT');
  });

  it('places the direct-cdn rule line BEFORE the proxy rule line', () => {
    const directCdnIdx = yaml.indexOf('  - RULE-SET,direct-cdn,DIRECT');
    const proxyIdx = yaml.indexOf('  - RULE-SET,proxy,🚀 节点选择');
    expect(directCdnIdx).toBeGreaterThan(-1);
    expect(proxyIdx).toBeGreaterThan(-1);
    expect(directCdnIdx).toBeLessThan(proxyIdx);
  });

  it('places the direct-cdn rule line AFTER the openai rule line', () => {
    // Sanity: ensure we placed it in the use-case rule cluster, not at the very top
    const openaiIdx = yaml.indexOf('  - RULE-SET,openai,🤖 AI 服务');
    const directCdnIdx = yaml.indexOf('  - RULE-SET,direct-cdn,DIRECT');
    expect(openaiIdx).toBeGreaterThan(-1);
    expect(directCdnIdx).toBeGreaterThan(openaiIdx);
  });
});
```

- [ ] **Step 2.2: Run tests to verify they FAIL**

```bash
cd /opt/apps/nextpanel-staging/apps/server
pnpm test --testPathPatterns=uri-builder.spec
```

Expected: 4 new tests fail (the existing tests still pass). Failure messages will include things like "Expected substring '  - RULE-SET,direct-cdn,DIRECT' was not found".

If tests pass, STOP and report `BLOCKED`.

- [ ] **Step 2.3: Update `uri-builder.ts` — add direct-cdn to RULE_NAMES, RULE_BEHAVIOR, rulesSection**

Open `apps/server/src/subscriptions/uri-builder.ts` and apply these changes:

**Edit 1**: Replace `RULE_NAMES` (line 700):

Find:
```typescript
const RULE_NAMES = ['reject', 'proxy', 'direct', 'cncidr', 'telegramcidr', 'netflix', 'youtube', 'apple', 'microsoft', 'openai'] as const;
```

Replace with:
```typescript
const RULE_NAMES = ['reject', 'proxy', 'direct', 'cncidr', 'telegramcidr', 'netflix', 'youtube', 'apple', 'microsoft', 'openai', 'direct-cdn'] as const;
```

**Edit 2**: Replace `RULE_BEHAVIOR` (lines 702-713):

Find:
```typescript
const RULE_BEHAVIOR: Record<typeof RULE_NAMES[number], string> = {
  reject: 'domain',
  proxy: 'domain',
  direct: 'domain',
  cncidr: 'ipcidr',
  telegramcidr: 'ipcidr',
  netflix: 'classical',
  youtube: 'classical',
  apple: 'classical',
  microsoft: 'classical',
  openai: 'classical',
};
```

Replace with:
```typescript
const RULE_BEHAVIOR: Record<typeof RULE_NAMES[number], string> = {
  reject: 'domain',
  proxy: 'domain',
  direct: 'domain',
  cncidr: 'ipcidr',
  telegramcidr: 'ipcidr',
  netflix: 'classical',
  youtube: 'classical',
  apple: 'classical',
  microsoft: 'classical',
  openai: 'classical',
  'direct-cdn': 'domain',
};
```

**Edit 3**: Replace the `rulesSection` array (lines 879-893):

Find:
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
    '  - RULE-SET,proxy,🚀 节点选择',
    '  - RULE-SET,direct,DIRECT',
    '  - RULE-SET,cncidr,DIRECT',
    '  - GEOIP,LAN,DIRECT',
    '  - GEOIP,CN,DIRECT',
    '  - MATCH,🐟 漏网之鱼',
  ].join('\n');
```

Replace with:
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
    '  - RULE-SET,direct-cdn,DIRECT',
    '  - RULE-SET,proxy,🚀 节点选择',
    '  - RULE-SET,direct,DIRECT',
    '  - RULE-SET,cncidr,DIRECT',
    '  - GEOIP,LAN,DIRECT',
    '  - GEOIP,CN,DIRECT',
    '  - MATCH,🐟 漏网之鱼',
  ].join('\n');
```

(Single line insert: `'  - RULE-SET,direct-cdn,DIRECT',` between openai and proxy.)

- [ ] **Step 2.4: Run tests to verify they PASS**

```bash
cd /opt/apps/nextpanel-staging/apps/server
pnpm test --testPathPatterns=uri-builder.spec
```

Expected: all 4 new tests pass + all existing tests still pass.

- [ ] **Step 2.5: Run full server suite to confirm no regressions**

```bash
cd /opt/apps/nextpanel-staging/apps/server
pnpm test
```

Expected: same 3 pre-existing failures (subscriptions/agent/metrics), no new failures, total passing count UP by 4.

- [ ] **Step 2.6: Commit**

```bash
cd /opt/apps/nextpanel-staging
git add apps/server/src/subscriptions/uri-builder.ts apps/server/src/subscriptions/uri-builder.spec.ts
git -c user.email="henianren@gmail.com" -c user.name="henianren" commit -m "feat(direct-cdn): emit direct-cdn rule provider + rule line in Clash YAML

Adds 'direct-cdn' to RULE_NAMES and RULE_BEHAVIOR (behavior: domain).
Inserts 'RULE-SET,direct-cdn,DIRECT' in rulesSection between the openai
and proxy rule lines, ensuring Steam Store traffic short-circuits to
DIRECT before the broader proxy ruleset can capture it.

4 unit tests verify provider declaration + rule line presence + correct
position relative to openai (after) and proxy (before).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
git log --oneline -3
```

---

## Task 3: Reload staging + manual smoke test

**Files:** None (deployment + verification only)

Server build was already done in Step 1.6. We need to confirm everything works end-to-end on staging by inspecting the actual subscription output.

- [ ] **Step 3.1: Rebuild server with the latest code from Task 2**

```bash
cd /opt/apps/nextpanel-staging/apps/server
rm -rf dist tsconfig.tsbuildinfo
NODE_OPTIONS='--max-old-space-size=1500' pnpm build 2>&1 | tail -3
ls -la dist/main.js
pm2 reload nextpanel-staging-server
sleep 8
```

Expected: build succeeds, dist/main.js exists, server reloads.

- [ ] **Step 3.2: Verify the rule endpoint still serves the static content**

```bash
curl -s http://127.0.0.1:3011/api/rules/direct-cdn
```

Expected (exact):
```
payload:
  - '+.steampowered.com'
  - '+.steamcontent.com'
  - '+.steamstatic.com'
  - '+.steamserver.net'
```

- [ ] **Step 3.3: Pick an existing subscription on staging and inspect its Clash YAML**

```bash
sudo -u postgres psql -d nextpanel_staging -tAc 'SELECT token FROM "Subscription" LIMIT 1;' 2>&1 | grep -vE 'unable to resolve'
```

If the result is empty, you'll need to create a subscription first. Otherwise, use that token:

```bash
TOKEN=<paste token from above>
curl -s "http://127.0.0.1:3011/api/subscriptions/link/${TOKEN}/clash" > /tmp/staging-clash.yaml
echo "lines: $(wc -l < /tmp/staging-clash.yaml)"
echo "--- rule-providers section (relevant slice) ---"
grep -A 4 "  direct-cdn:" /tmp/staging-clash.yaml
echo "--- rules section ---"
grep -E "RULE-SET|GEOIP|MATCH" /tmp/staging-clash.yaml
```

Expected output of the rules section (in this exact order):
```
  - RULE-SET,reject,REJECT
  - RULE-SET,netflix,🎬 流媒体
  - RULE-SET,youtube,🎬 流媒体
  - RULE-SET,apple,🍎 Apple
  - RULE-SET,microsoft,🪟 Microsoft
  - RULE-SET,telegramcidr,📱 Telegram
  - RULE-SET,openai,🤖 AI 服务
  - RULE-SET,direct-cdn,DIRECT
  - RULE-SET,proxy,🚀 节点选择
  - RULE-SET,direct,DIRECT
  - RULE-SET,cncidr,DIRECT
  - GEOIP,LAN,DIRECT
  - GEOIP,CN,DIRECT
  - MATCH,🐟 漏网之鱼
```

The `direct-cdn:` block should also show `behavior: domain` and `url: "https://staging.pomeloagi.com/api/rules/direct-cdn"`.

- [ ] **Step 3.4: External end-to-end check (via Cloudflare)**

```bash
# from your local machine (or any internet-connected client)
curl -s "https://staging.pomeloagi.com/api/rules/direct-cdn"
```

Expected: same payload as Step 3.2, served via Cloudflare → staging Nginx → backend port 3011.

- [ ] **Step 3.5: User-facing manual verification (you do this in OpenClash)**

This step requires user action — controller should pause here and ask the user to verify:

1. Open OpenClash → 配置文件订阅 → find your staging subscription URL (https://staging.pomeloagi.com/api/subscriptions/link/{token}/clash) — if you don't have one configured, add it temporarily
2. Click 「更新」 to fetch the new YAML
3. Apply the config
4. In OpenClash 「连接」/「Connections」 panel, visit `store.steampowered.com` from a browser
5. Verify the connection is routed to `DIRECT` (not via any proxy node)
6. Visit `steamcommunity.com` and verify it routes to `🚀 节点选择` (a proxy)

If any of these fail, STOP and report the discrepancy.

---

## Task 4: Promote to production (manual approval gate)

**Files:** `/opt/apps/nextpanel/` (production directory)

⚠️ **Do NOT execute this task without explicit user approval.** Task 3 manual smoke test must pass and the user must say something like "升 prod" / "go to production" / explicit OK.

The same prod-deploy logic from the previous iteration (`docs/superpowers/plans/2026-04-25-custom-ai-provider.md` Task 9), but **without** the `prisma migrate deploy` step (no DB migration in this iteration).

- [ ] **Step 4.1: Verify prod current state**

```bash
SSHPASS='f335VTHWGOBper' SSH_ASKPASS=/tmp/np/askpass.sh SSH_ASKPASS_REQUIRE=force \
  ssh -o StrictHostKeyChecking=accept-new root@156.245.145.112 \
    "cd /opt/apps/nextpanel && git log --oneline -1 && pm2 list | grep -E 'nextpanel-(server|web) ' | grep -v staging"
```

Expected: prod is on `feature/custom-ai-provider` at `b02ba1d` (or newer if user did manual ops), both PM2 processes online.

- [ ] **Step 4.2: Bundle staging branch and fetch into prod**

```bash
SSHPASS='f335VTHWGOBper' SSH_ASKPASS=/tmp/np/askpass.sh SSH_ASKPASS_REQUIRE=force \
  ssh -o StrictHostKeyChecking=accept-new root@156.245.145.112 "set -e
cd /opt/apps/nextpanel-staging
git bundle create /tmp/direct-cdn.bundle main..feature/direct-cdn-rule
git bundle list-heads /tmp/direct-cdn.bundle
cd /opt/apps/nextpanel
git fetch /tmp/direct-cdn.bundle 'refs/heads/feature/direct-cdn-rule:refs/heads/feature/direct-cdn-rule'
git checkout feature/direct-cdn-rule
git log --oneline -5"
```

Expected: prod branch switches to `feature/direct-cdn-rule` with the same HEAD as staging.

- [ ] **Step 4.3: Build server on prod (no migration this iteration)**

```bash
SSHPASS='f335VTHWGOBper' SSH_ASKPASS=/tmp/np/askpass.sh SSH_ASKPASS_REQUIRE=force \
  ssh -o StrictHostKeyChecking=accept-new root@156.245.145.112 "set -e
cd /opt/apps/nextpanel/apps/server
rm -rf dist tsconfig.tsbuildinfo
NODE_OPTIONS='--max-old-space-size=1500' pnpm build 2>&1 | tail -3
ls -la dist/main.js"
```

Expected: build succeeds. NOTE: web build is NOT needed (no frontend changes in this iteration).

- [ ] **Step 4.4: PM2 graceful reload (server only — web unchanged)**

```bash
SSHPASS='f335VTHWGOBper' SSH_ASKPASS=/tmp/np/askpass.sh SSH_ASKPASS_REQUIRE=force \
  ssh -o StrictHostKeyChecking=accept-new root@156.245.145.112 "pm2 reload nextpanel-server && sleep 8 && pm2 list | grep -E 'nextpanel-(server|web) ' | grep -v staging"
```

Expected: nextpanel-server uptime resets, web stays as it was.

- [ ] **Step 4.5: Verify prod endpoint serves the rule + rules section in subscription is correct**

```bash
SSHPASS='f335VTHWGOBper' SSH_ASKPASS=/tmp/np/askpass.sh SSH_ASKPASS_REQUIRE=force \
  ssh -o StrictHostKeyChecking=accept-new root@156.245.145.112 \
    "echo '=== prod /api/rules/direct-cdn ===' && curl -s http://127.0.0.1:3001/api/rules/direct-cdn && echo && echo '=== external via Cloudflare ===' && curl -s -o /dev/null -w 'HTTP %{http_code}\n' -m 10 https://pomeloagi.com/api/rules/direct-cdn"
```

External:
```bash
# from any internet-connected client
curl -s https://pomeloagi.com/api/rules/direct-cdn
```

Expected: 200 OK + the 4 Steam domain payload.

- [ ] **Step 4.6: User-facing prod verification**

Pause and ask user to:
1. Refresh subscription in OpenClash (production URL: https://pomeloagi.com/api/subscriptions/link/{token}/clash)
2. Apply config
3. Verify Steam Store traffic now routes DIRECT
4. Verify the rest of NextPanel (servers list, nodes, login, AI Provider settings) still works

If any issue: rollback via Step 4.7. If all good: deployment is complete.

- [ ] **Step 4.7: Rollback procedure (only if Step 4.5 / 4.6 fails)**

```bash
SSHPASS='f335VTHWGOBper' SSH_ASKPASS=/tmp/np/askpass.sh SSH_ASKPASS_REQUIRE=force \
  ssh -o StrictHostKeyChecking=accept-new root@156.245.145.112 "cd /opt/apps/nextpanel && git checkout feature/custom-ai-provider && cd apps/server && rm -rf dist tsconfig.tsbuildinfo && NODE_OPTIONS='--max-old-space-size=1500' pnpm build 2>&1 | tail -2 && pm2 reload nextpanel-server"
```

Returns prod to the previous iteration's HEAD. No DB rollback needed (this iteration had no migration).

---

## Final state after all tasks

`feature/direct-cdn-rule` branch on staging:
```
<task2 commit>  feat(direct-cdn): emit direct-cdn rule provider + rule line
<task1 commit>  feat(direct-cdn): add inline static rule support + direct-cdn rule set
b5ad682         docs(direct-cdn): spec for hardcoded Steam-direct CDN rule set
b02ba1d         docs: ... (previous iteration's tail)
...
```

Prod `/opt/apps/nextpanel/` is on the same branch at the same HEAD. Branch is **never merged to main** per the user's directive.

After Task 4 succeeds, the controller should also:
- Push `feature/direct-cdn-rule` to the user's fork at `PomeloR611/nextpanel` (using the existing gh credential helper) following the same pattern as the previous iteration
- Update the iteration block in `README.md` to reflect this iteration's completion (similar to `b02ba1d`)
- Commit the README update + push to fork
