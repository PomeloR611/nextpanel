import { RulesService, RULE_DEFS } from './rules.service';
import { PrismaService } from '../prisma.service';
import { NotFoundException } from '@nestjs/common';

// Prevent @Interval decorator from scheduling real timers
jest.mock('@nestjs/schedule', () => ({
  Interval: () => () => undefined,
}));

global.fetch = jest.fn();

const mockPrisma = {
  ruleCache: {
    findUnique: jest.fn(),
    upsert: jest.fn(),
  },
} as unknown as PrismaService;

const svc = new RulesService(mockPrisma);

beforeEach(() => {
  jest.clearAllMocks();
  (global.fetch as jest.Mock).mockResolvedValue({
    ok: true,
    text: jest.fn().mockResolvedValue('rule-content'),
  });
  (mockPrisma.ruleCache.upsert as jest.Mock).mockResolvedValue({});
});

describe('RulesService', () => {
  describe('getContent', () => {
    it('throws NotFoundException for unknown rule name', async () => {
      await expect(svc.getContent('unknown-rule')).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when rule is not yet cached', async () => {
      (mockPrisma.ruleCache.findUnique as jest.Mock).mockResolvedValue(null);
      await expect(svc.getContent('reject')).rejects.toThrow(NotFoundException);
    });

    it('returns content and behavior for a cached rule', async () => {
      (mockPrisma.ruleCache.findUnique as jest.Mock).mockResolvedValue({
        name: 'reject',
        content: 'some-rules',
      });

      const result = await svc.getContent('reject');
      expect(result.content).toBe('some-rules');
      expect(result.behavior).toBe(RULE_DEFS.reject.behavior);
    });
  });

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
});
