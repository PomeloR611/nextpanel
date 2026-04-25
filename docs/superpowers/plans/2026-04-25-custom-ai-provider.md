# Custom AI Provider Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

---

## ⚠️ EXECUTION CONTEXT (read first)

**This plan executes against a STAGING environment, not Windows local development.** Implementation iterates on a server-resident clone, then promotes to production after validation.

| | |
|---|---|
| **Working directory (all paths in this plan)** | `/opt/apps/nextpanel-staging/` on `156.245.145.112` |
| **Branch** | `feature/custom-ai-provider` |
| **Database** | `nextpanel_staging` (separate from prod's `nextpanel`) |
| **Backend port** | 3011 (prod is 3001) |
| **Frontend port** | 3010 (prod is 3000) |
| **PM2 processes** | `nextpanel-staging-server`, `nextpanel-staging-web` |
| **External URL** | https://staging.pomeloagi.com |
| **Staging admin** | admin / StAg1ngP@ssw0rd |

### How subagents must execute commands

Every shell command in tasks below runs on the staging server via SSH:

```bash
SSHPASS='f335VTHWGOBper' SSH_ASKPASS=/tmp/np/askpass.sh SSH_ASKPASS_REQUIRE=force   ssh -o StrictHostKeyChecking=accept-new root@156.245.145.112     "cd /opt/apps/nextpanel-staging && <COMMAND>"
```

Where `<COMMAND>` is the actual command shown in the task. Replace any `D:/工程/nextpanel/...` path references in original tasks below with `/opt/apps/nextpanel-staging/...`.

### File reading and writing

Subagents reading code can also read it from the Windows local mirror at `D:/工程/nextpanel/` (same git history). But writing/editing must happen on staging via `ssh ... "cat > file <<EOF ... EOF"` heredoc patterns or the Edit tool targeting the local mirror followed by an scp.

**Simplest pattern**: use SSH heredoc to write files directly on staging. No local mirror sync needed.

### After every code-changing task

Reload staging PM2 processes to verify the change works in the running stack:

```bash
ssh ... "pm2 reload nextpanel-staging-server nextpanel-staging-web"
sleep 5
ssh ... "curl -s -o /dev/null -w 'staging: %{http_code}\n' -H 'Host: staging.pomeloagi.com' http://127.0.0.1/"
```
Expected: 307 (redirect to /servers).

### Git identity

All commits use:
```bash
git -c user.email="henianren@gmail.com" -c user.name="henianren" commit -m "..."
```

(NextPanel server has no global git config; inline identity required.)

### Why this structure

The original plan (below) was drafted assuming Windows local + docker-compose postgres. This staging-based execution achieves the user's stated goal: *validate the new feature on staging using the production deployment process before touching production.*

After all tasks 1-7 complete on staging, Task 8 validates manually, then NEW Task 9 (added at the end) handles the production deployment.

---

# Custom AI Provider Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow NextPanel users to point its AI integration at any OpenAI-compatible endpoint (OpenRouter / OpenAI / DeepSeek / MiniMax / Kimi / 智谱 / 通义 / custom) instead of being locked to OpenRouter.

**Architecture:** Add a single `baseURL` column to the existing `OpenRouterSetting` table; replace 3 hardcoded `https://openrouter.ai/api/v1` literals in the backend service with `${config.baseURL}`; add a Provider preset dropdown in the settings page that auto-fills the baseURL field. Module name, table name, API routes, encrypted-field name all kept as-is to minimize diff and risk to the running production deployment.

**Tech Stack:** NestJS 10 + Prisma 5 + PostgreSQL 16 (backend) · Next.js 15 + React 19 + Ant Design 5 + TanStack Query (frontend) · Jest + ts-jest (tests). All on the existing `feature/custom-ai-provider` branch.

**Source spec:** [docs/superpowers/specs/2026-04-25-custom-ai-provider-design.md](../specs/2026-04-25-custom-ai-provider-design.md)

---

## Prerequisites

Before starting, ensure:

- [x] On branch `feature/custom-ai-provider` (already done by brainstorming step)
- [ ] Repository root: `D:/工程/nextpanel`
- [ ] PostgreSQL accessible for development. Two options:
  - **A. Docker (recommended for first iteration)**: `docker compose up -d` from repo root → DB at `postgresql://postgres:password@localhost:5432/nextpannel`
  - **B. Existing remote dev DB tunnel**: ensure `ssh -N -f nextpanel-db` works (covered by `pnpm dev` script auto-tunnel)
- [ ] `apps/server/.env` exists with valid `DATABASE_URL` pointing to that DB, plus `JWT_SECRET` and `ENCRYPTION_KEY` (`openssl rand -hex 32` for each)
- [ ] `pnpm install` already run at repo root (no new deps in this plan)
- [ ] DB has existing migrations applied: `cd apps/server && pnpm exec prisma migrate deploy`

**Critical safety constraint (carried from spec):** This branch must NOT be merged to `main` without explicit user approval. All commits land on `feature/custom-ai-provider`.

---

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `apps/server/prisma/schema.prisma` | Modify line 449-456 | Add `baseURL` column |
| `apps/server/prisma/migrations/{TS}_add_baseurl_to_openrouter/migration.sql` | Create (auto by Prisma) | Forward migration SQL |
| `apps/server/src/openrouter/dto/upsert-openrouter-setting.dto.ts` | Modify | Accept `baseURL` from API |
| `apps/server/src/openrouter/openrouter-settings.service.ts` | Modify | Read/write `baseURL` |
| `apps/server/src/openrouter/openrouter-settings.service.spec.ts` | Create | Unit tests for the above |
| `apps/server/src/openrouter/openrouter.service.ts` | Modify (3 lines) | Use `config.baseURL` instead of hardcoded URL |
| `apps/server/src/openrouter/openrouter.service.spec.ts` | Create | Unit tests asserting URL composition |
| `apps/web/src/types/api.ts` | Modify line 286-296 | Add `baseURL` to types |
| `apps/web/src/lib/ai-providers.ts` | Create | Provider preset constants |
| `apps/web/src/app/(dashboard)/settings/openrouter/page.tsx` | Modify | Provider dropdown + Base URL input |

8 tasks total. Estimated ~2-4 hours total wall time.

---

## Task 1: Add `baseURL` column to OpenRouterSetting schema

**Files:**
- Modify: `apps/server/prisma/schema.prisma:449-456`
- Create: `apps/server/prisma/migrations/{TIMESTAMP}_add_baseurl_to_openrouter/migration.sql` (auto-generated)

- [ ] **Step 1.1: Edit Prisma schema**

Open `apps/server/prisma/schema.prisma`, find the `OpenRouterSetting` model (currently lines 449-456) and replace it with:

```prisma
model OpenRouterSetting {
  id         String   @id @default(cuid())
  apiKeyEnc  String
  baseURL    String   @default("https://openrouter.ai/api/v1")
  model      String   @default("anthropic/claude-sonnet-4")
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
}
```

(Single change: insert the `baseURL` line between `apiKeyEnc` and `model`.)

- [ ] **Step 1.2: Generate and apply migration**

```bash
cd D:/工程/nextpanel/apps/server
pnpm exec prisma migrate dev --name add_baseurl_to_openrouter
```

Expected output:
```
Applying migration `<TIMESTAMP>_add_baseurl_to_openrouter`
The following migration(s) have been created and applied from new schema changes:
migrations/
  └─ <TIMESTAMP>_add_baseurl_to_openrouter/
    └─ migration.sql
✔ Generated Prisma Client (vX.Y.Z) to ./node_modules/@prisma/client
```

- [ ] **Step 1.3: Verify migration SQL is exactly what we expect**

```bash
cat apps/server/prisma/migrations/*_add_baseurl_to_openrouter/migration.sql
```

Expected content:
```sql
-- AlterTable
ALTER TABLE "OpenRouterSetting" ADD COLUMN "baseURL" TEXT NOT NULL DEFAULT 'https://openrouter.ai/api/v1';
```

If the SQL differs (e.g., Prisma generates extra statements), STOP and investigate before proceeding.

- [ ] **Step 1.4: Verify Prisma Client picks up the new field**

```bash
cd apps/server
pnpm exec tsc --noEmit
```

Expected: 0 errors. (TypeScript will see the new field via `@prisma/client` regenerated types.)

- [ ] **Step 1.5: Commit**

```bash
cd D:/工程/nextpanel
git add apps/server/prisma/schema.prisma apps/server/prisma/migrations/
git -c user.email="henianren@gmail.com" -c user.name="henianren" commit -m "feat(ai-provider): add baseURL column to OpenRouterSetting

ALTER TABLE ADD COLUMN with default value — instant operation in Postgres,
no lock, existing rows backfilled to https://openrouter.ai/api/v1.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Add `baseURL` to UpsertOpenRouterSettingDto

**Files:**
- Modify: `apps/server/src/openrouter/dto/upsert-openrouter-setting.dto.ts`

- [ ] **Step 2.1: Edit DTO**

Replace the entire file `apps/server/src/openrouter/dto/upsert-openrouter-setting.dto.ts` with:

```typescript
import { IsString, IsOptional, IsUrl } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class UpsertOpenRouterSettingDto {
  @ApiProperty({ description: 'API Key (encrypted at rest)' })
  @IsString()
  apiKey: string;

  @ApiPropertyOptional({
    description: 'OpenAI-compatible API base URL',
    default: 'https://openrouter.ai/api/v1',
  })
  @IsOptional()
  @IsUrl({ require_tld: false, require_protocol: true })
  baseURL?: string;

  @ApiPropertyOptional({ description: '模型名称', default: 'anthropic/claude-sonnet-4' })
  @IsOptional()
  @IsString()
  model?: string;
}
```

(Two changes: import `IsUrl`, add the `baseURL` field. `require_tld: false` allows `localhost`-style URLs for self-hosted endpoints.)

- [ ] **Step 2.2: Verify TypeScript compiles**

```bash
cd D:/工程/nextpanel/apps/server
pnpm exec tsc --noEmit
```

Expected: 0 errors.

- [ ] **Step 2.3: Commit**

```bash
cd D:/工程/nextpanel
git add apps/server/src/openrouter/dto/upsert-openrouter-setting.dto.ts
git -c user.email="henianren@gmail.com" -c user.name="henianren" commit -m "feat(ai-provider): accept baseURL in UpsertOpenRouterSettingDto

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: TDD — OpenRouterSettingsService reads/writes baseURL

**Files:**
- Create: `apps/server/src/openrouter/openrouter-settings.service.spec.ts`
- Modify: `apps/server/src/openrouter/openrouter-settings.service.ts`

- [ ] **Step 3.1: Write failing test file**

Create new file `apps/server/src/openrouter/openrouter-settings.service.spec.ts`:

```typescript
import { OpenRouterSettingsService } from './openrouter-settings.service';
import { PrismaService } from '../prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';

const mockPrisma = {
  openRouterSetting: {
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    count: jest.fn(),
  },
} as unknown as PrismaService;

const mockCrypto = {
  encrypt: jest.fn((s: string) => `enc(${s})`),
  decrypt: jest.fn((s: string) => s.replace(/^enc\(|\)$/g, '')),
} as unknown as CryptoService;

describe('OpenRouterSettingsService', () => {
  let service: OpenRouterSettingsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new OpenRouterSettingsService(mockPrisma, mockCrypto);
  });

  describe('get()', () => {
    it('returns baseURL alongside other public fields', async () => {
      (mockPrisma.openRouterSetting.findFirst as jest.Mock).mockResolvedValue({
        id: 'cfg1',
        apiKeyEnc: 'enc(secret)',
        baseURL: 'https://api.minimax.chat/v1',
        model: 'MiniMax-Text-01',
        createdAt: new Date('2026-01-01'),
        updatedAt: new Date('2026-01-02'),
      });

      const result = await service.get();

      expect(result).toEqual({
        id: 'cfg1',
        baseURL: 'https://api.minimax.chat/v1',
        model: 'MiniMax-Text-01',
        createdAt: new Date('2026-01-01'),
        updatedAt: new Date('2026-01-02'),
      });
      expect(result).not.toHaveProperty('apiKeyEnc');
    });

    it('returns null when no row exists', async () => {
      (mockPrisma.openRouterSetting.findFirst as jest.Mock).mockResolvedValue(null);
      expect(await service.get()).toBeNull();
    });
  });

  describe('getDecrypted()', () => {
    it('returns decrypted apiKey, baseURL, and model', async () => {
      (mockPrisma.openRouterSetting.findFirst as jest.Mock).mockResolvedValue({
        id: 'cfg1',
        apiKeyEnc: 'enc(sk-test)',
        baseURL: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
      });

      const result = await service.getDecrypted();

      expect(result).toEqual({
        apiKey: 'sk-test',
        baseURL: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
      });
    });
  });

  describe('upsert()', () => {
    it('creates new row with baseURL when none exists', async () => {
      (mockPrisma.openRouterSetting.findFirst as jest.Mock).mockResolvedValue(null);
      (mockPrisma.openRouterSetting.create as jest.Mock).mockImplementation(({ data }) => ({
        id: 'new1',
        ...data,
      }));

      await service.upsert({
        apiKey: 'sk-new',
        baseURL: 'https://api.minimax.chat/v1',
        model: 'MiniMax-Text-01',
      });

      expect(mockPrisma.openRouterSetting.create).toHaveBeenCalledWith({
        data: {
          apiKeyEnc: 'enc(sk-new)',
          baseURL: 'https://api.minimax.chat/v1',
          model: 'MiniMax-Text-01',
        },
        select: { id: true, baseURL: true, model: true, createdAt: true, updatedAt: true },
      });
    });

    it('updates existing row preserving baseURL when not provided', async () => {
      (mockPrisma.openRouterSetting.findFirst as jest.Mock).mockResolvedValue({
        id: 'cfg1',
        apiKeyEnc: 'enc(old)',
        baseURL: 'https://openrouter.ai/api/v1',
        model: 'anthropic/claude-sonnet-4',
      });

      await service.upsert({ apiKey: 'sk-rotated' });

      expect(mockPrisma.openRouterSetting.update).toHaveBeenCalledWith({
        where: { id: 'cfg1' },
        data: {
          apiKeyEnc: 'enc(sk-rotated)',
          baseURL: 'https://openrouter.ai/api/v1', // preserved
          model: 'anthropic/claude-sonnet-4', // preserved
        },
        select: { id: true, baseURL: true, model: true, createdAt: true, updatedAt: true },
      });
    });

    it('uses default baseURL when creating with only apiKey', async () => {
      (mockPrisma.openRouterSetting.findFirst as jest.Mock).mockResolvedValue(null);
      (mockPrisma.openRouterSetting.create as jest.Mock).mockResolvedValue({});

      await service.upsert({ apiKey: 'sk-bare' });

      expect(mockPrisma.openRouterSetting.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            baseURL: 'https://openrouter.ai/api/v1',
          }),
        }),
      );
    });
  });
});
```

- [ ] **Step 3.2: Run test, verify FAIL**

```bash
cd D:/工程/nextpanel/apps/server
pnpm test -- --testPathPattern=openrouter-settings.service.spec
```

Expected output: All tests FAIL because the current service doesn't return `baseURL`. Failures look like:
```
Expected: { ..., baseURL: 'https://api.minimax.chat/v1', ... }
Received: { ..., model: 'MiniMax-Text-01', ... }   // missing baseURL
```

If tests pass somehow, STOP — the test isn't actually testing what we think.

- [ ] **Step 3.3: Update the service**

Replace `apps/server/src/openrouter/openrouter-settings.service.ts` with:

```typescript
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { CryptoService } from '../common/crypto/crypto.service';
import { UpsertOpenRouterSettingDto } from './dto/upsert-openrouter-setting.dto';

const DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';
const DEFAULT_MODEL = 'anthropic/claude-sonnet-4';

@Injectable()
export class OpenRouterSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  async get() {
    const setting = await this.prisma.openRouterSetting.findFirst();
    if (!setting) return null;
    return {
      id: setting.id,
      baseURL: setting.baseURL,
      model: setting.model,
      createdAt: setting.createdAt,
      updatedAt: setting.updatedAt,
    };
  }

  async getDecrypted() {
    const setting = await this.prisma.openRouterSetting.findFirst();
    if (!setting) return null;
    return {
      apiKey: this.crypto.decrypt(setting.apiKeyEnc),
      baseURL: setting.baseURL,
      model: setting.model,
    };
  }

  async upsert(dto: UpsertOpenRouterSettingDto) {
    const apiKeyEnc = this.crypto.encrypt(dto.apiKey);
    const existing = await this.prisma.openRouterSetting.findFirst();

    if (existing) {
      return this.prisma.openRouterSetting.update({
        where: { id: existing.id },
        data: {
          apiKeyEnc,
          baseURL: dto.baseURL ?? existing.baseURL,
          model: dto.model ?? existing.model,
        },
        select: { id: true, baseURL: true, model: true, createdAt: true, updatedAt: true },
      });
    }

    return this.prisma.openRouterSetting.create({
      data: {
        apiKeyEnc,
        baseURL: dto.baseURL ?? DEFAULT_BASE_URL,
        model: dto.model ?? DEFAULT_MODEL,
      },
      select: { id: true, baseURL: true, model: true, createdAt: true, updatedAt: true },
    });
  }

  async remove() {
    const existing = await this.prisma.openRouterSetting.findFirst();
    if (!existing) throw new NotFoundException('OpenRouter 未配置');
    await this.prisma.openRouterSetting.delete({ where: { id: existing.id } });
  }

  async isConfigured(): Promise<boolean> {
    const count = await this.prisma.openRouterSetting.count();
    return count > 0;
  }
}
```

(Changes: extract default constants, add `baseURL` to all three reading/writing methods, add `baseURL: true` to all `select` clauses.)

- [ ] **Step 3.4: Run test, verify PASS**

```bash
pnpm test -- --testPathPattern=openrouter-settings.service.spec
```

Expected: 5 tests passed, 0 failed.

- [ ] **Step 3.5: Commit**

```bash
cd D:/工程/nextpanel
git add apps/server/src/openrouter/openrouter-settings.service.ts apps/server/src/openrouter/openrouter-settings.service.spec.ts
git -c user.email="henianren@gmail.com" -c user.name="henianren" commit -m "feat(ai-provider): persist and return baseURL in settings service

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: TDD — OpenRouterService uses config.baseURL

**Files:**
- Create: `apps/server/src/openrouter/openrouter.service.spec.ts`
- Modify: `apps/server/src/openrouter/openrouter.service.ts`

- [ ] **Step 4.1: Write failing test file**

Create `apps/server/src/openrouter/openrouter.service.spec.ts`:

```typescript
import { OpenRouterService } from './openrouter.service';
import { OpenRouterSettingsService } from './openrouter-settings.service';
import { BadRequestException } from '@nestjs/common';

// Mock the global fetch
const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;

const mockSettings = {
  getDecrypted: jest.fn(),
} as unknown as OpenRouterSettingsService;

describe('OpenRouterService — baseURL composition', () => {
  let service: OpenRouterService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new OpenRouterService(mockSettings);
  });

  it('listModels() calls {baseURL}/models', async () => {
    (mockSettings.getDecrypted as jest.Mock).mockResolvedValue({
      apiKey: 'sk-x',
      baseURL: 'https://api.minimax.chat/v1',
      model: 'MiniMax-Text-01',
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [] }),
    });

    await service.listModels();

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.minimax.chat/v1/models',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer sk-x' }),
      }),
    );
  });

  it('testConnection() calls {baseURL}/chat/completions', async () => {
    (mockSettings.getDecrypted as jest.Mock).mockResolvedValue({
      apiKey: 'sk-deep',
      baseURL: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
    });
    fetchMock.mockResolvedValue({ ok: true });

    await service.testConnection();

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.deepseek.com/v1/chat/completions',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('extractFromUrl() calls {baseURL}/chat/completions for AI extraction', async () => {
    (mockSettings.getDecrypted as jest.Mock).mockResolvedValue({
      apiKey: 'sk-or',
      baseURL: 'https://openrouter.ai/api/v1',
      model: 'anthropic/claude-sonnet-4',
    });

    // First fetch is the URL fetch (HTML)
    fetchMock.mockResolvedValueOnce({
      ok: true,
      text: async () => '<html>price: $5/mo</html>',
    });
    // Second fetch is the AI call
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: '{"name":"Test","price":"$5/mo","regions":["US"]}',
            },
          },
        ],
      }),
    });

    await service.extractFromUrl('https://example.com');

    // Find the OpenAI-format chat completions call
    const aiCall = fetchMock.mock.calls.find(([url]) =>
      typeof url === 'string' && url.endsWith('/chat/completions'),
    );
    expect(aiCall).toBeDefined();
    expect(aiCall![0]).toBe('https://openrouter.ai/api/v1/chat/completions');
  });

  it('throws if not configured', async () => {
    (mockSettings.getDecrypted as jest.Mock).mockResolvedValue(null);
    await expect(service.listModels()).rejects.toThrow(BadRequestException);
  });
});
```

- [ ] **Step 4.2: Run test, verify FAIL**

```bash
cd D:/工程/nextpanel/apps/server
pnpm test -- --testPathPattern=openrouter.service.spec
```

Expected: Tests FAIL because the service still uses hardcoded `https://openrouter.ai/api/v1` URLs. Test 1 will fail with:
```
Expected: 'https://api.minimax.chat/v1/models'
Received: 'https://openrouter.ai/api/v1/models'
```

- [ ] **Step 4.3: Update OpenRouterService — replace 3 hardcoded URLs**

In `apps/server/src/openrouter/openrouter.service.ts`, make these 3 surgical edits:

**Edit 1** — line 21 area, in `listModels()`:

Replace:
```typescript
    const res = await fetch('https://openrouter.ai/api/v1/models', {
```
with:
```typescript
    const res = await fetch(`${config.baseURL}/models`, {
```

**Edit 2** — line 50 area, in `testConnection()`:

Replace:
```typescript
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
```
with:
```typescript
      const res = await fetch(`${config.baseURL}/chat/completions`, {
```

**Edit 3** — line 124 area, in `extractFromUrl()`:

Replace:
```typescript
      const apiRes = await fetch('https://openrouter.ai/api/v1/chat/completions', {
```
with:
```typescript
      const apiRes = await fetch(`${config.baseURL}/chat/completions`, {
```

(All three rely on `config` from `await this.settings.getDecrypted()` which now returns `baseURL` per Task 3.)

- [ ] **Step 4.4: Run test, verify PASS**

```bash
pnpm test -- --testPathPattern=openrouter.service.spec
```

Expected: 4 tests passed, 0 failed.

- [ ] **Step 4.5: Run full test suite to confirm nothing else broke**

```bash
pnpm test
```

Expected: All existing tests still pass plus the new ones. Look for "Tests: X passed, Y total".

- [ ] **Step 4.6: Commit**

```bash
cd D:/工程/nextpanel
git add apps/server/src/openrouter/openrouter.service.ts apps/server/src/openrouter/openrouter.service.spec.ts
git -c user.email="henianren@gmail.com" -c user.name="henianren" commit -m "feat(ai-provider): use config.baseURL instead of hardcoded openrouter.ai

3 fetch() call sites in listModels / testConnection / extractFromUrl now
read baseURL from the decrypted settings record. Default value (set at
DB level via Task 1 migration) preserves OpenRouter behavior.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Update frontend TypeScript types

**Files:**
- Modify: `apps/web/src/types/api.ts:286-296`

- [ ] **Step 5.1: Edit types**

In `apps/web/src/types/api.ts`, find the existing `OpenRouterSetting` and `UpsertOpenRouterSettingDto` interfaces (currently lines 286-296) and replace with:

```typescript
export interface OpenRouterSetting {
  id: string;
  baseURL: string;
  model: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertOpenRouterSettingDto {
  apiKey: string;
  baseURL?: string;
  model?: string;
}
```

(Two changes: `baseURL: string` added to `OpenRouterSetting` (required, since DB column is NOT NULL); `baseURL?: string` added to `UpsertOpenRouterSettingDto` (optional, server fills default).)

- [ ] **Step 5.2: Verify TypeScript compiles**

```bash
cd D:/工程/nextpanel/apps/web
pnpm exec tsc --noEmit
```

Expected: 0 errors. (`page.tsx` doesn't currently access `baseURL`, so adding the field doesn't break anything.)

- [ ] **Step 5.3: Commit**

```bash
cd D:/工程/nextpanel
git add apps/web/src/types/api.ts
git -c user.email="henianren@gmail.com" -c user.name="henianren" commit -m "feat(ai-provider): add baseURL to frontend OpenRouter types

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: Create AI provider preset constants

**Files:**
- Create: `apps/web/src/lib/ai-providers.ts`

- [ ] **Step 6.1: Create the constants file**

Create new file `apps/web/src/lib/ai-providers.ts`:

```typescript
/**
 * AI Provider presets for the OpenRouter (now generic) settings page.
 *
 * The DB column is still `baseURL` on `OpenRouterSetting`. This file
 * is purely a frontend helper to auto-fill the URL/model fields when
 * the user picks a known provider.
 *
 * To add a new provider: append a new object below. No backend change
 * needed as long as the provider speaks OpenAI-compatible /v1/chat/completions.
 */
export interface AIProviderPreset {
  /** Internal key, used as Select value. */
  id: string;
  /** Display label in the dropdown. */
  label: string;
  /** OpenAI-compatible base URL, e.g. https://api.minimax.chat/v1 */
  baseURL: string;
  /** Suggested default model name for this provider. */
  defaultModel: string;
}

export const AI_PROVIDER_PRESETS: AIProviderPreset[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseURL: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-4',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseURL: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseURL: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    baseURL: 'https://api.minimax.chat/v1',
    defaultModel: 'MiniMax-Text-01',
  },
  {
    id: 'moonshot',
    label: 'Kimi (Moonshot)',
    baseURL: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
  },
  {
    id: 'qwen',
    label: '通义千问',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
  },
  {
    id: 'custom',
    label: '自定义',
    baseURL: '',
    defaultModel: '',
  },
];

/** Find which preset matches a given baseURL (for restoring UI state from saved config). */
export function detectPreset(baseURL: string | undefined): AIProviderPreset {
  if (!baseURL) return AI_PROVIDER_PRESETS[0]; // OpenRouter default
  const found = AI_PROVIDER_PRESETS.find((p) => p.baseURL && p.baseURL === baseURL);
  return found ?? AI_PROVIDER_PRESETS[AI_PROVIDER_PRESETS.length - 1]; // 自定义
}
```

- [ ] **Step 6.2: Verify import path resolves**

```bash
cd D:/工程/nextpanel/apps/web
pnpm exec tsc --noEmit
```

Expected: 0 errors.

- [ ] **Step 6.3: Commit**

```bash
cd D:/工程/nextpanel
git add apps/web/src/lib/ai-providers.ts
git -c user.email="henianren@gmail.com" -c user.name="henianren" commit -m "feat(ai-provider): add provider preset constants for settings UI

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: Update settings page UI with Provider dropdown + Base URL field

**Files:**
- Modify: `apps/web/src/app/(dashboard)/settings/openrouter/page.tsx`

This is the largest task. Replace the entire file with the version below — easier and safer than splicing edits.

- [ ] **Step 7.1: Replace the page file**

Open `apps/web/src/app/(dashboard)/settings/openrouter/page.tsx` and replace its entire content with:

```typescript
'use client';

import { useEffect, useState } from 'react';
import { App, Alert, AutoComplete, Button, Card, Form, Input, Select, Space, Tag, Typography } from 'antd';
import { CheckCircleOutlined, CloseCircleOutlined, DeleteOutlined, ApiOutlined } from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { openRouterApi } from '@/lib/api';
import PageHeader from '@/components/common/PageHeader';
import { AI_PROVIDER_PRESETS, detectPreset } from '@/lib/ai-providers';
import type { UpsertOpenRouterSettingDto } from '@/types/api';

const { Text } = Typography;

function formatPrice(prompt: string, completion: string): string {
  const p = parseFloat(prompt) * 1_000_000;
  const c = parseFloat(completion) * 1_000_000;
  if (p === 0 && c === 0) return '免费';
  return `$${p.toFixed(2)} / $${c.toFixed(2)} per 1M tokens`;
}

interface FormValues extends UpsertOpenRouterSettingDto {
  providerId: string;
}

export default function OpenRouterSettingsPage() {
  const { message, modal } = App.useApp();
  const qc = useQueryClient();
  const [form] = Form.useForm<FormValues>();
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [providerId, setProviderId] = useState<string>(AI_PROVIDER_PRESETS[0].id);

  const { data: setting } = useQuery({
    queryKey: ['openrouter-settings'],
    queryFn: () => openRouterApi.getSettings().then((r) => r.data),
  });

  const { data: models, isLoading: modelsLoading, isError: modelsError } = useQuery({
    queryKey: ['openrouter-models', setting?.baseURL],
    queryFn: () => openRouterApi.listModels().then((r) => r.data),
    enabled: !!setting,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });

  // Restore form state from saved setting
  useEffect(() => {
    if (setting) {
      const preset = detectPreset(setting.baseURL);
      setProviderId(preset.id);
      form.setFieldsValue({
        providerId: preset.id,
        baseURL: setting.baseURL,
        model: setting.model,
        apiKey: '',
      });
    }
  }, [setting, form]);

  function handleProviderChange(newId: string) {
    setProviderId(newId);
    const preset = AI_PROVIDER_PRESETS.find((p) => p.id === newId);
    if (!preset) return;
    // Update baseURL & model unless 自定义 (empty values)
    form.setFieldsValue({
      providerId: newId,
      baseURL: preset.baseURL,
      model: preset.defaultModel,
    });
    setTestResult(null);
  }

  const saveMutation = useMutation({
    mutationFn: (values: FormValues) => {
      const { providerId: _ignored, ...payload } = values;
      return openRouterApi.upsertSettings(payload);
    },
    onSuccess: () => {
      message.success('AI Provider 配置已保存');
      setTestResult(null);
      qc.invalidateQueries({ queryKey: ['openrouter-settings'] });
      qc.invalidateQueries({ queryKey: ['openrouter-models'] });
    },
    onError: (err: { response?: { data?: { message?: string | string[] } } }) => {
      const msg = err.response?.data?.message;
      message.error(Array.isArray(msg) ? msg[0] : msg ?? '保存失败');
    },
  });

  const removeMutation = useMutation({
    mutationFn: () => openRouterApi.removeSettings(),
    onSuccess: () => {
      message.success('AI Provider 配置已删除');
      form.resetFields();
      setProviderId(AI_PROVIDER_PRESETS[0].id);
      setTestResult(null);
      qc.invalidateQueries({ queryKey: ['openrouter-settings'] });
      qc.invalidateQueries({ queryKey: ['openrouter-models'] });
    },
    onError: () => message.error('删除失败'),
  });

  function handleSave() {
    form.validateFields().then((values) => {
      if (setting && !values.apiKey) {
        message.warning('更新配置时需要重新输入 API Key');
        return;
      }
      saveMutation.mutate(values);
    });
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const model = form.getFieldValue('model') as string;
      const res = await openRouterApi.test(model || undefined);
      setTestResult(res.data);
      if (res.data.success) {
        message.success(res.data.message);
      } else {
        message.error(res.data.message);
      }
    } catch {
      setTestResult({ success: false, message: '测试请求失败' });
      message.error('测试请求失败');
    } finally {
      setTesting(false);
    }
  }

  function handleRemove() {
    modal.confirm({
      title: '确认删除 AI Provider 配置？',
      content: '删除后将无法使用 AI 自动识别服务商信息。',
      okText: '删除',
      okType: 'danger',
      onOk: () => removeMutation.mutate(),
    });
  }

  const isCustom = providerId === 'custom';
  const modelOptions = (models ?? []).map((m) => ({
    value: m.id,
    label: (
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>{m.name}</span>
        <Text type="secondary" style={{ fontSize: 11 }}>{formatPrice(m.promptPrice, m.completionPrice)}</Text>
      </div>
    ),
  }));

  return (
    <Card style={{ boxShadow: '0 1px 4px rgba(0,0,0,0.08)' }}>
      <PageHeader title="AI Provider" />

      {/* 配置状态 */}
      <div style={{ marginBottom: 16 }}>
        {setting ? (
          <Space>
            <Tag color="green" icon={<CheckCircleOutlined />}>已配置</Tag>
            <Text type="secondary">当前提供商:{detectPreset(setting.baseURL).label}</Text>
            <Text type="secondary">模型:{setting.model}</Text>
          </Space>
        ) : (
          <Tag color="default">未配置</Tag>
        )}
        {testResult && (
          <Tag
            color={testResult.success ? 'green' : 'red'}
            icon={testResult.success ? <CheckCircleOutlined /> : <CloseCircleOutlined />}
            style={{ marginLeft: 8 }}
          >
            {testResult.message}
          </Tag>
        )}
      </div>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 24 }}
        message="配置说明"
        description={
          <div>
            <div>用于服务器推荐功能中的 AI 自动识别(从 URL 提取服务商名称、价格、地区)。</div>
            <div>支持任意 OpenAI 兼容的 API 端点(OpenRouter、OpenAI、DeepSeek、MiniMax、Kimi、智谱、通义,或自托管 LLM)。</div>
          </div>
        }
      />

      <Form
        form={form}
        layout="vertical"
        style={{ maxWidth: 640 }}
        initialValues={{
          providerId: AI_PROVIDER_PRESETS[0].id,
          baseURL: AI_PROVIDER_PRESETS[0].baseURL,
          model: AI_PROVIDER_PRESETS[0].defaultModel,
        }}
      >
        <Form.Item name="providerId" label="提供商" rules={[{ required: true }]}>
          <Select
            options={AI_PROVIDER_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
            onChange={handleProviderChange}
          />
        </Form.Item>

        <Form.Item
          name="baseURL"
          label="Base URL"
          rules={[
            { required: true, message: '请输入 Base URL' },
            {
              pattern: /^https?:\/\/.+/i,
              message: 'URL 必须以 http:// 或 https:// 开头',
            },
          ]}
          extra={isCustom ? '可填写任意 OpenAI 兼容端点,例如 http://localhost:11434/v1' : '由提供商预设填充'}
        >
          <Input readOnly={!isCustom} placeholder="https://..." />
        </Form.Item>

        <Form.Item
          name="apiKey"
          label="API Key"
          rules={setting ? [] : [{ required: true, message: '请输入 API Key' }]}
          extra={setting ? '留空保持不变' : ''}
        >
          <Input.Password placeholder="sk-..." />
        </Form.Item>

        <Form.Item
          name="model"
          label="模型"
          rules={[{ required: true, message: '请输入模型名称' }]}
          extra={modelsError ? '该提供商不支持自动列出模型,请手填模型名' : undefined}
        >
          <AutoComplete
            options={modelOptions}
            placeholder="例如:MiniMax-Text-01 / deepseek-chat / gpt-4o-mini"
            filterOption={(input, option) => {
              const v = (option?.value as string) ?? '';
              return v.toLowerCase().includes(input.toLowerCase());
            }}
            disabled={modelsLoading}
            allowClear
          />
        </Form.Item>

        <Form.Item>
          <Space wrap>
            <Button type="primary" onClick={handleSave} loading={saveMutation.isPending}>
              保存
            </Button>
            {setting && (
              <>
                <Button
                  icon={<ApiOutlined />}
                  onClick={handleTest}
                  loading={testing}
                >
                  测试连接
                </Button>
                <Button
                  danger
                  icon={<DeleteOutlined />}
                  onClick={handleRemove}
                  loading={removeMutation.isPending}
                >
                  删除配置
                </Button>
              </>
            )}
          </Space>
        </Form.Item>
      </Form>
    </Card>
  );
}
```

Key changes from original:
1. Imported `AI_PROVIDER_PRESETS`, `detectPreset` from new constants file
2. Imported `AutoComplete` from `antd`
3. Added `providerId` to form (UI-only, stripped from payload via `const { providerId: _ignored, ...payload } = values`)
4. Added Provider Select with `handleProviderChange`
5. Added Base URL Input with `readOnly={!isCustom}` and URL pattern validation
6. Changed model field from `Select`/`Input` ternary to `AutoComplete` (works whether models load or not)
7. `modelsError` state from `useQuery` enables friendly degradation when provider's `/v1/models` fails
8. Page title changed from "OpenRouter" to "AI Provider"
9. Status tag now shows detected provider label
10. Removed the OpenRouter-specific "前往 openrouter.ai/keys" link since multiple providers supported

- [ ] **Step 7.2: Verify TypeScript compiles**

```bash
cd D:/工程/nextpanel/apps/web
pnpm exec tsc --noEmit
```

Expected: 0 errors.

- [ ] **Step 7.3: Verify Next.js builds (catches issues tsc misses)**

```bash
pnpm build
```

Expected: build succeeds with all routes compiled. Look for `/settings/openrouter` in the route list. (This may take 30-90 seconds.)

- [ ] **Step 7.4: Commit**

```bash
cd D:/工程/nextpanel
git add apps/web/src/app/\(dashboard\)/settings/openrouter/page.tsx
git -c user.email="henianren@gmail.com" -c user.name="henianren" commit -m "feat(ai-provider): provider dropdown + base URL field in settings page

- Provider Select with 8 presets (OpenRouter / OpenAI / DeepSeek /
  MiniMax / Kimi / 智谱 / 通义 / 自定义)
- Base URL Input, readOnly except in 'custom' mode
- Model field upgraded to AutoComplete (graceful degradation when
  /v1/models is not implemented by provider)
- Page title and status reflect generic AI Provider naming

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 8: Manual smoke test

**No file changes, no commit.** This task verifies the full flow works end-to-end.

- [ ] **Step 8.1: Start dev environment**

In two terminals:

Terminal A (backend):
```bash
cd D:/工程/nextpanel/apps/server
pnpm dev
```
Wait for "Nest application successfully started".

Terminal B (frontend):
```bash
cd D:/工程/nextpanel/apps/web
pnpm dev:clean
```
Wait for "Ready in Xs" on port 3400.

- [ ] **Step 8.2: Verify existing OpenRouter config still works**

1. Open `http://localhost:3400/login`, log in as admin
2. Navigate to **设置 → AI Provider** (formerly OpenRouter)
3. Verify the page loads with status "已配置" if your dev DB has an existing record (otherwise this step is N/A)
4. Verify "提供商" dropdown shows "OpenRouter" if existing record's baseURL is `https://openrouter.ai/api/v1`
5. Click **测试连接** → Expected: success message (or known-good error if API key is fake — point is no crash)

- [ ] **Step 8.3: Switch to MiniMax preset**

1. In the **提供商** dropdown, select **MiniMax**
2. Verify Base URL auto-fills to `https://api.minimax.chat/v1`
3. Verify 模型 field updates to `MiniMax-Text-01`
4. Enter a valid MiniMax API key
5. Click **保存** → expect "AI Provider 配置已保存"
6. Click **测试连接** → expect success

- [ ] **Step 8.4: Verify VPS extraction works on MiniMax**

1. Navigate to **设置 → 推荐服务器** (or wherever extraction is exposed)
2. Click "用 URL 自动识别" with a real VPS provider URL (e.g. `https://www.vultr.com/products/cloud-compute/`)
3. Verify the AI extracts `{name, price, regions}` successfully (might take 10-60 seconds)

- [ ] **Step 8.5: Verify "自定义" preset**

1. Switch to **自定义** in the dropdown
2. Verify Base URL becomes editable (no longer read-only)
3. Try entering `not-a-url` → frontend rejects with "URL 必须以 http:// 或 https:// 开头"
4. Enter `http://localhost:11434/v1` (Ollama) → frontend accepts
5. (Optional) If you have Ollama running locally with `llama3` pulled, save and test connection

- [ ] **Step 8.6: Switch back to OpenRouter, confirm everything still functions**

1. Select **OpenRouter** from dropdown → Base URL reverts to `https://openrouter.ai/api/v1`
2. Re-enter your OpenRouter key, save
3. **测试连接** → success
4. Confirm "AI Provider" status displays "OpenRouter" preset detected

- [ ] **Step 8.7 (optional but recommended): Test rollback path**

Without making any code changes, simulate a rollback:

```bash
git checkout main
cd apps/web && pnpm build
cd ../server && pnpm build
# DO NOT actually restart pm2 in production — just confirm code compiles on main
git checkout feature/custom-ai-provider
```

This confirms `main` still builds cleanly (no migration leaks into the schema since we never edited main's files).

---

## Summary of commits this plan produces

After completing all tasks, the branch will have these commits on top of `bd9e4ce` (the spec commit):

```
feat(ai-provider): add baseURL column to OpenRouterSetting       [Task 1]
feat(ai-provider): accept baseURL in UpsertOpenRouterSettingDto  [Task 2]
feat(ai-provider): persist and return baseURL in settings service [Task 3]
feat(ai-provider): use config.baseURL instead of hardcoded openrouter.ai [Task 4]
feat(ai-provider): add baseURL to frontend OpenRouter types      [Task 5]
feat(ai-provider): add provider preset constants for settings UI [Task 6]
feat(ai-provider): provider dropdown + base URL field in settings page [Task 7]
```

7 implementation commits + 1 spec commit = 8 total on `feature/custom-ai-provider`. None on `main`.

## Deployment to production (out of scope for this plan)

After all tasks pass and manual smoke test confirms behavior, the production deployment is documented in the spec and the README on this branch. Summary:

```bash
# On 156.245.145.112 in /opt/apps/nextpanel
git fetch origin && git checkout feature/custom-ai-provider
pnpm install && pnpm -r build
cd apps/server && pnpm exec prisma migrate deploy
pm2 reload nextpanel-server nextpanel-web
```

DO NOT do this until you've signed off on the manual smoke test.

---

## Task 9: Promote to production (manual approval gate)

**Files affected:** `/opt/apps/nextpanel/` on `156.245.145.112` (production directory; until now untouched by this plan)

⚠️ **Do NOT execute this task without explicit user approval.** Task 8 staging smoke tests must all pass first, and the user must say something like "upgrade prod" / "go to production" / explicit OK.

The reason: the production database is the user's only persistent OpenRouter config and possibly their only working AI integration. Any mistake here affects them directly. Staging exists precisely to catch issues before this gate.

### Pre-deploy checklist (subagent must confirm before proceeding)

- [ ] **Step 9.1: Verify prerequisites**

```bash
SSHPASS='f335VTHWGOBper' SSH_ASKPASS=/tmp/np/askpass.sh SSH_ASKPASS_REQUIRE=force   ssh -o StrictHostKeyChecking=accept-new root@156.245.145.112     "echo '=== current prod state ===' &&
     cd /opt/apps/nextpanel &&
     git log --oneline -1 &&
     pm2 list | grep -E 'nextpanel-(server|web)' &&
     curl -sI -m 10 https://pomeloagi.com/ | head -1"
```

Expected: prod still on `main`, both PM2 processes online, https returns 307 (or 200).

- [ ] **Step 9.2: Backup prod DB before migration**

```bash
ssh ... "sudo -u postgres pg_dump nextpanel > /opt/backups/nextpanel/pre-ai-provider-$(date +%Y%m%d-%H%M%S).sql && ls -lh /opt/backups/nextpanel/ | tail -3"
```

Expected: dump file created, size ~100KB-1MB depending on data.

- [ ] **Step 9.3: Bundle staging branch and ship to prod path**

The feature branch lives at `/opt/apps/nextpanel-staging/` with all 7 implementation commits + this plan. Prod's git remote points to upstream `tripplemay/nextpanel` which we don't write to. So we bundle from staging and apply to prod:

```bash
ssh ... "cd /opt/apps/nextpanel-staging && git bundle create /tmp/feature-final.bundle main..feature/custom-ai-provider && cd /opt/apps/nextpanel && git fetch /tmp/feature-final.bundle 'refs/heads/feature/custom-ai-provider:refs/heads/feature/custom-ai-provider'"
```

- [ ] **Step 9.4: Switch prod to feature branch**

```bash
ssh ... "cd /opt/apps/nextpanel && git checkout feature/custom-ai-provider && git log --oneline -3"
```

Expected: HEAD now at the latest implementation commit.

- [ ] **Step 9.5: Install + build on prod**

```bash
ssh ... "cd /opt/apps/nextpanel && pnpm install --no-frozen-lockfile 2>&1 | tail -3 && cd apps/server && pnpm exec prisma generate 2>&1 | tail -2"
ssh ... "cd /opt/apps/nextpanel/packages/shared && pnpm build 2>&1 | tail -2"
ssh ... "cd /opt/apps/nextpanel/apps/server && rm -rf dist tsconfig.tsbuildinfo && NODE_OPTIONS='--max-old-space-size=1500' pnpm build 2>&1 | tail -3"
ssh ... "cd /opt/apps/nextpanel/apps/web && rm -rf .next && NODE_OPTIONS='--max-old-space-size=1500' NEXT_TELEMETRY_DISABLED=1 pnpm build 2>&1 | tail -5"
```

Expected: each step completes without error. `apps/server/dist/main.js` must exist (non-empty), and `apps/web/.next/BUILD_ID` must exist.

- [ ] **Step 9.6: Apply migration to prod DB**

```bash
ssh ... "cd /opt/apps/nextpanel/apps/server && pnpm exec prisma migrate deploy 2>&1 | tail -10"
```

Expected: `1 migration found in prisma/migrations` then `Applying migration <TIMESTAMP>_add_baseurl_to_openrouter` then `The following migration(s) have been applied`.

- [ ] **Step 9.7: PM2 reload (graceful, < 3s downtime)**

```bash
ssh ... "pm2 reload nextpanel-server nextpanel-web && sleep 5 && pm2 list | grep nextpanel-"
```

Expected: both processes show `online` with uptime reset.

- [ ] **Step 9.8: Verify production stack**

```bash
# Backend health
ssh ... "curl -s -o /dev/null -w 'backend login: %{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{\"username\":\"admin\",\"password\":\"<PROD_PASSWORD>\"}' http://127.0.0.1:3001/api/auth/login"
# Web health (via Cloudflare)
curl -s -o /dev/null -w 'https prod: %{http_code}\n' -L -m 15 https://pomeloagi.com/
```

Expected: backend 201, https 200.

If any of these fail → immediately run **Step 9.10 rollback**.

- [ ] **Step 9.9: Manual sanity check (user does this in browser)**

Pause for user to confirm at https://pomeloagi.com :
1. Login still works
2. Servers list still loads with both `156.245.145.112` and `163.128.99.148` showing ONLINE
3. Nodes page loads
4. Settings → AI Provider page now shows the new Provider dropdown
5. Existing OpenRouter config status still displays

If user gives green light, deployment is complete. If issues → run rollback.

- [ ] **Step 9.10: Rollback procedure (only if Step 9.8 / 9.9 fails)**

```bash
ssh ... "cd /opt/apps/nextpanel && git checkout main && pm2 reload nextpanel-server nextpanel-web"
# Optional: drop the new column to fully restore old schema (only if downgrade is desired)
# Otherwise the column stays harmlessly with default value
```

Old code on `main` doesn't reference `baseURL`, so the column being present is irrelevant. Reverting code + reload restores prior behavior.

If you also want to restore DB (e.g., if seed/data corruption): `sudo -u postgres psql nextpanel < /opt/backups/nextpanel/pre-ai-provider-<TS>.sql`

---

## Final commit summary (after all tasks complete)

`feature/custom-ai-provider` branch on staging contains in order:

1. `bd9e4ce` — docs: spec
2. `52d2980` — docs: plan
3. (new) — feat: schema migration
4. (new) — feat: DTO baseURL
5. (new) — feat: settings service baseURL
6. (new) — feat: service.ts use config.baseURL
7. (new) — feat: frontend types
8. (new) — feat: provider preset constants
9. (new) — feat: settings page UI

After Task 9 succeeds, prod `/opt/apps/nextpanel/` is on the same branch at the same HEAD. The branch is **never merged to main** per the user's directive.
