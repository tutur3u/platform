import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resourcesHelp } from './resources';
import { type ResourceBudget, selectBudgetTicket } from './resources-budget';
import {
  atomicJson,
  defaultResourceConfig,
  readResourceConfig,
} from './resources-config';
import {
  comparePriorityTickets,
  compareTicketAge,
  effectiveTicketPriority,
  parseResourcePriority,
  type ResourcePriority,
  resolvePriorityAging,
  resolveTicketPriority,
  sortTicketsByPriority,
  ticketPriority,
} from './resources-priority';
import { chooseTicket } from './resources-queue';
import type { ResourceOwner } from './resources-slots';

const tempDirs: string[] = [];

async function makeTempHome(lanes = 1) {
  const dir = await realpath(
    await mkdtemp(join(tmpdir(), 'ttr-priority-unit-'))
  );
  tempDirs.push(dir);
  await atomicJson(join(dir, 'config.json'), {
    ...defaultResourceConfig(),
    roots: [dir],
    validationLanes: lanes,
    vitestWorkers: 2,
    buildJobs: 2,
  });
  return dir;
}

function makeTicket(
  id: string,
  queuedAt: number | string,
  priority?: string,
  overrides: Partial<ResourceOwner> = {}
) {
  const iso =
    typeof queuedAt === 'number' ? new Date(queuedAt).toISOString() : queuedAt;
  const stamp = typeof queuedAt === 'number' ? queuedAt : 0;
  const owner: ResourceOwner = {
    scheduler: 2,
    pid: process.pid,
    token: id,
    cwd: '/tmp/repo',
    tool: 'vitest',
    command: `vitest ${id}`,
    queuedAt: iso,
    ...(priority !== undefined ? { priority } : {}),
    ...overrides,
  };
  return {
    path: `/home/queue/${stamp}-${id}.json`,
    owner,
  };
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const perm of permutations(rest)) out.push([items[i]!, ...perm]);
  }
  return out;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

describe('resource priority parsing and configuration', () => {
  it('resolves priority from flag, env default, or normal fallback', () => {
    expect(resolveTicketPriority(undefined, {})).toBe('normal');
    expect(
      resolveTicketPriority(undefined, { TTR_RESOURCES_PRIORITY: '' })
    ).toBe('normal');
    expect(
      resolveTicketPriority(undefined, { TTR_RESOURCES_PRIORITY: 'background' })
    ).toBe('background');
    expect(
      resolveTicketPriority(undefined, { TTR_RESOURCES_PRIORITY: 'urgent' })
    ).toBe('urgent');
    expect(
      resolveTicketPriority('release-train', {
        TTR_RESOURCES_PRIORITY: 'background',
      })
    ).toBe('release-train');
    expect(
      resolveTicketPriority('urgent', { TTR_RESOURCES_PRIORITY: 'invalid' })
    ).toBe('urgent');
    for (const value of [
      'release-train',
      'urgent',
      'normal',
      'background',
    ] as const) {
      expect(parseResourcePriority(value)).toBe(value);
    }
  });

  it('rejects invalid priorities and rejects release-train from TTR_RESOURCES_PRIORITY', () => {
    expect(() => parseResourcePriority('high', '--priority')).toThrow(
      '--priority must be one of: release-train, urgent, normal, background.'
    );
    expect(() =>
      resolveTicketPriority(undefined, {
        TTR_RESOURCES_PRIORITY: 'release-train',
      })
    ).toThrow('TTR_RESOURCES_PRIORITY cannot set release-train');
    expect(() =>
      resolveTicketPriority(undefined, { TTR_RESOURCES_PRIORITY: 'URGENT' })
    ).toThrow(
      'TTR_RESOURCES_PRIORITY must be one of: urgent, normal, background'
    );
    expect(() =>
      resolveTicketPriority(undefined, { TTR_RESOURCES_PRIORITY: '   ' })
    ).toThrow('TTR_RESOURCES_PRIORITY');
  });

  it('resolves aging solely from shared config.json and defaults, ignoring ambient env vars', async () => {
    const previousBg = process.env.TTR_RESOURCES_AGING_BACKGROUND_MINUTES;
    const previousNormal = process.env.TTR_RESOURCES_AGING_NORMAL_MINUTES;
    process.env.TTR_RESOURCES_AGING_BACKGROUND_MINUTES = '0.001';
    process.env.TTR_RESOURCES_AGING_NORMAL_MINUTES = '0.001';
    try {
      expect(resolvePriorityAging(undefined)).toEqual({
        backgroundToNormalMinutes: 30,
        normalToUrgentMinutes: 60,
      });
      expect(
        resolvePriorityAging({
          priorityAging: {
            backgroundToNormalMinutes: 15,
            normalToUrgentMinutes: 45,
          },
        })
      ).toEqual({
        backgroundToNormalMinutes: 15,
        normalToUrgentMinutes: 45,
      });
    } finally {
      if (previousBg === undefined)
        delete process.env.TTR_RESOURCES_AGING_BACKGROUND_MINUTES;
      else process.env.TTR_RESOURCES_AGING_BACKGROUND_MINUTES = previousBg;
      if (previousNormal === undefined)
        delete process.env.TTR_RESOURCES_AGING_NORMAL_MINUTES;
      else process.env.TTR_RESOURCES_AGING_NORMAL_MINUTES = previousNormal;
    }

    const home = await makeTempHome();
    await atomicJson(join(home, 'config.json'), {
      ...defaultResourceConfig(),
      roots: [home],
      priorityAging: {
        backgroundToNormalMinutes: 20,
        normalToUrgentMinutes: 40,
      },
    });
    const config = await readResourceConfig(home);
    expect(config?.priorityAging).toEqual({
      backgroundToNormalMinutes: 20,
      normalToUrgentMinutes: 40,
    });

    await atomicJson(join(home, 'config.json'), {
      ...defaultResourceConfig(),
      roots: [home],
      priorityAging: { backgroundToNormalMinutes: 0 },
    });
    await expect(readResourceConfig(home)).rejects.toThrow('priorityAging');
  });

  it('falls back to normal for unknown stored priorities without throwing', () => {
    const base = Date.parse('2026-12-01T10:00:00.000Z');
    const unknown = makeTicket('future', base, 'future-priority-v9');
    const urgent = makeTicket('urgent', base + 1_000, 'urgent');
    const bg = makeTicket('bg', base - 1_000, 'background');

    expect(ticketPriority(unknown.owner)).toBe('normal');
    expect(effectiveTicketPriority(unknown.owner, base + 5 * 60_000)).toBe(
      'normal'
    );
    expect(effectiveTicketPriority(unknown.owner, base + 60 * 60_000)).toBe(
      'urgent'
    );
    expect(
      sortTicketsByPriority([bg, unknown, urgent], base + 5_000).map(
        (entry) => entry.owner.token
      )
    ).toEqual(['urgent', 'future', 'bg']);
  });

  it('documents priority rules, release-train guard note, shim behavior, and config aging in help text', () => {
    const help = resourcesHelp();
    expect(help).toContain(
      '--priority <release-train|urgent|normal|background>'
    );
    expect(help).toContain('TTR_RESOURCES_PRIORITY');
    expect(help).toContain('explicit --priority release-train');
    expect(help).toContain('no further caller guard');
    expect(help).toContain('Shims ignore TTR_RESOURCES_PRIORITY');
    expect(help).toContain('config.json priorityAging');
    expect(help).toContain('30m');
    expect(help).toContain('60m');
    expect(help).not.toContain('TTR_RESOURCES_AGING_');
  });
});

describe('priority ordering, transitivity, clock skew, aging, and budget', () => {
  const base = Date.parse('2026-12-01T10:00:00.000Z');
  const minute = 60_000;

  it('orders tickets by class: release-train > urgent > normal > background', () => {
    const bg = makeTicket('bg', base, 'background');
    const normal = makeTicket('normal', base + 1_000, 'normal');
    const urgent = makeTicket('urgent', base + 2_000, 'urgent');
    const train = makeTicket('train', base + 3_000, 'release-train');

    const ordered = sortTicketsByPriority(
      [bg, normal, urgent, train],
      base + 5_000
    );
    expect(ordered.map((entry) => entry.owner.token)).toEqual([
      'train',
      'urgent',
      'normal',
      'bg',
    ]);

    const config = defaultResourceConfig();
    expect(
      chooseTicket(config, [bg, normal, urgent, train], [], base + 5_000)
    ).toBe(train.path);
    expect(chooseTicket(config, [bg, normal, urgent], [], base + 5_000)).toBe(
      urgent.path
    );
    expect(chooseTicket(config, [bg, normal], [], base + 5_000)).toBe(
      normal.path
    );
    expect(chooseTicket(config, [bg], [], base + 5_000)).toBe(bg.path);
  });

  it('preserves FIFO within class, handles queuedAt ties, and clamps future clock skew', () => {
    const u1 = makeTicket('u1', base + 1_000, 'urgent');
    const u2 = makeTicket('u2', base + 2_000, 'urgent');
    const n1 = makeTicket('n1', base + 500, 'normal');
    const n2 = makeTicket('n2', base + 1_500, 'normal');
    const b1 = makeTicket('b1', base + 100, 'background');
    const b2 = makeTicket('b2', base + 200, 'background');
    const r1 = makeTicket('r1', base + 4_000, 'release-train');
    const r2 = makeTicket('r2', base + 5_000, 'release-train');

    expect(
      sortTicketsByPriority(
        [b2, n2, r2, u2, b1, n1, r1, u1],
        base + 10_000
      ).map((entry) => entry.owner.token)
    ).toEqual(['r1', 'r2', 'u1', 'u2', 'n1', 'n2', 'b1', 'b2']);

    // Identical queuedAt breaks ties deterministically by queue path.
    const sameA = makeTicket('aaa', base, 'normal');
    const sameB = makeTicket('bbb', base, 'normal');
    const sameC = makeTicket('ccc', base, 'normal');
    for (const perm of permutations([sameA, sameB, sameC])) {
      expect(
        sortTicketsByPriority(perm, base).map((entry) => entry.owner.token)
      ).toEqual(['aaa', 'bbb', 'ccc']);
    }

    // Future queuedAt (clock skew) clamps wait time to 0 and never promotes early.
    const futureBg = makeTicket('future-bg', base + 60 * minute, 'background');
    const currentNormal = makeTicket('cur-normal', base, 'normal');
    expect(effectiveTicketPriority(futureBg.owner, base)).toBe('background');
    expect(
      chooseTicket(
        defaultResourceConfig(),
        [futureBg, currentNormal],
        [],
        base + 10 * minute
      )
    ).toBe(currentNormal.path);
  });

  it('orders finite queuedAt before non-finite transitively across all permutations', () => {
    const early = {
      ...makeTicket('z-early', base + 1_000, 'normal'),
      path: '/home/queue/z-early.json',
    };
    const late = {
      ...makeTicket('a-late', base + 2_000, 'normal'),
      path: '/home/queue/a-late.json',
    };
    const invalidA = {
      ...makeTicket('m-invalid-a', 'not-a-date', 'normal'),
      path: '/home/queue/m-invalid-a.json',
    };
    const invalidB = {
      ...makeTicket('b-invalid-b', 'still-invalid', 'normal'),
      path: '/home/queue/b-invalid-b.json',
    };

    // Transitivity check: early < late < invalidB < invalidA regardless of path prefix.
    expect(
      compareTicketAge(
        { queuedAt: early.owner.queuedAt, path: early.path },
        { queuedAt: late.owner.queuedAt, path: late.path }
      )
    ).toBeLessThan(0);
    expect(
      compareTicketAge(
        { queuedAt: late.owner.queuedAt, path: late.path },
        { queuedAt: invalidB.owner.queuedAt, path: invalidB.path }
      )
    ).toBeLessThan(0);
    expect(
      compareTicketAge(
        { queuedAt: early.owner.queuedAt, path: early.path },
        { queuedAt: invalidB.owner.queuedAt, path: invalidB.path }
      )
    ).toBeLessThan(0);
    expect(comparePriorityTickets(early, invalidB, base + 5_000)).toBeLessThan(
      0
    );

    for (const perm of permutations([early, late, invalidA, invalidB])) {
      expect(
        sortTicketsByPriority(perm, base + 5_000).map(
          (entry) => entry.owner.token
        )
      ).toEqual(['z-early', 'a-late', 'b-invalid-b', 'm-invalid-a']);
    }

    // Same transitive guarantee inside selectBudgetTicket.
    const budget: ResourceBudget = {
      lanes: 2,
      tokens: 4,
      memoryGiB: 16,
      borrow: true,
      projects: [
        { id: 'alpha', roots: ['/alpha'], lanes: 1, tokens: 2, memoryGiB: 8 },
      ],
    };
    const entries = [early, late, invalidA, invalidB].map((entry) => ({
      path: entry.path,
      queuedAt: entry.owner.queuedAt,
      priority: 'normal' as ResourcePriority,
      effectivePriority: 'normal' as ResourcePriority,
      demand: { project: 'alpha', tokens: 1, memoryGiB: 4 },
    }));
    for (const perm of permutations(entries)) {
      expect(selectBudgetTicket(budget, perm, []).selected?.path).toBe(
        early.path
      );
    }
  });

  it('promotes waiting tickets with bounded aging and prevents starvation', () => {
    const bg = makeTicket('bg', base, 'background');
    const normal = makeTicket('normal', base + 5 * minute, 'normal');
    const urgent = makeTicket('urgent', base + 10 * minute, 'urgent');
    const train = makeTicket('train', base + 120 * minute, 'release-train');

    expect(effectiveTicketPriority(bg.owner, base + 29 * minute)).toBe(
      'background'
    );
    expect(
      chooseTicket(
        defaultResourceConfig(),
        [bg, normal],
        [],
        base + 29 * minute
      )
    ).toBe(normal.path);

    expect(effectiveTicketPriority(bg.owner, base + 30 * minute)).toBe(
      'normal'
    );
    expect(
      chooseTicket(
        defaultResourceConfig(),
        [bg, normal],
        [],
        base + 30 * minute
      )
    ).toBe(bg.path);

    expect(effectiveTicketPriority(normal.owner, base + 64 * minute)).toBe(
      'normal'
    );
    expect(
      chooseTicket(
        defaultResourceConfig(),
        [normal, urgent],
        [],
        base + 64 * minute
      )
    ).toBe(urgent.path);

    expect(effectiveTicketPriority(normal.owner, base + 65 * minute)).toBe(
      'urgent'
    );
    expect(
      chooseTicket(
        defaultResourceConfig(),
        [normal, urgent],
        [],
        base + 65 * minute
      )
    ).toBe(normal.path);

    expect(effectiveTicketPriority(bg.owner, base + 89 * minute)).toBe(
      'normal'
    );
    expect(effectiveTicketPriority(bg.owner, base + 90 * minute)).toBe(
      'urgent'
    );
    expect(
      chooseTicket(
        defaultResourceConfig(),
        [bg, urgent],
        [],
        base + 90 * minute
      )
    ).toBe(bg.path);

    const nextDay = base + 24 * 60 * minute;
    expect(effectiveTicketPriority(bg.owner, nextDay)).toBe('urgent');
    expect(effectiveTicketPriority(normal.owner, nextDay)).toBe('urgent');
    expect(effectiveTicketPriority(urgent.owner, nextDay)).toBe('urgent');
    expect(
      chooseTicket(
        defaultResourceConfig(),
        [bg, normal, urgent, train],
        [],
        nextDay
      )
    ).toBe(train.path);
  });

  it('honors custom aging thresholds from shared config.json', () => {
    const bg = makeTicket('bg', base, 'background');
    const normal = makeTicket('normal', base + 1 * minute, 'normal');
    const urgent = makeTicket('urgent', base + 2 * minute, 'urgent');
    const config = {
      ...defaultResourceConfig(),
      priorityAging: {
        backgroundToNormalMinutes: 5,
        normalToUrgentMinutes: 10,
      },
    };

    expect(chooseTicket(config, [bg, normal], [], base + 4 * minute)).toBe(
      normal.path
    );
    expect(chooseTicket(config, [bg, normal], [], base + 5 * minute)).toBe(
      bg.path
    );
    expect(chooseTicket(config, [normal, urgent], [], base + 11 * minute)).toBe(
      normal.path
    );
  });

  it('orders cross-project budget heads by priority while keeping share reclaim ahead of borrowing', () => {
    const budget: ResourceBudget = {
      lanes: 2,
      tokens: 4,
      memoryGiB: 16,
      borrow: true,
      projects: [
        { id: 'alpha', roots: ['/alpha'], lanes: 1, tokens: 2, memoryGiB: 8 },
        { id: 'beta', roots: ['/beta'], lanes: 1, tokens: 2, memoryGiB: 8 },
      ],
    };
    const alphaBg = {
      path: '/q/1000-a-bg.json',
      queuedAt: new Date(base).toISOString(),
      priority: 'background',
      effectivePriority: 'background' as const,
      demand: { project: 'alpha', tokens: 2, memoryGiB: 8 },
    };
    const alphaUrgent = {
      path: '/q/2000-a-urgent.json',
      queuedAt: new Date(base + 1_000).toISOString(),
      priority: 'urgent',
      effectivePriority: 'urgent' as const,
      demand: { project: 'alpha', tokens: 2, memoryGiB: 8 },
    };
    const betaNormal = {
      path: '/q/1500-b-normal.json',
      queuedAt: new Date(base + 500).toISOString(),
      priority: 'normal',
      effectivePriority: 'normal' as const,
      demand: { project: 'beta', tokens: 2, memoryGiB: 8 },
    };
    // Both fit in own shares: alpha urgent beats older alpha bg and beta normal.
    expect(
      selectBudgetTicket(budget, [alphaBg, alphaUrgent, betaNormal], [])
        .selected?.path
    ).toBe(alphaUrgent.path);

    // Share reclaim vs priority: beta already occupies its 1-lane share and
    // wants to borrow with an urgent ticket; alpha is below share with a
    // background ticket. Share reclaim still protects alpha's reserved share.
    const betaRunning = {
      demand: { project: 'beta', tokens: 2, memoryGiB: 8 },
    };
    const betaBorrowUrgent = {
      path: '/q/1100-b-urgent.json',
      queuedAt: new Date(base + 100).toISOString(),
      priority: 'urgent',
      effectivePriority: 'urgent' as const,
      demand: { project: 'beta', tokens: 2, memoryGiB: 8 },
    };
    const reclaimResult = selectBudgetTicket(
      budget,
      [alphaBg, betaBorrowUrgent],
      [betaRunning]
    );
    expect(reclaimResult.selected?.path).toBe(alphaBg.path);
    expect(reclaimResult.blocked[betaBorrowUrgent.path]).toMatch(/reclaiming/u);
  });
});
