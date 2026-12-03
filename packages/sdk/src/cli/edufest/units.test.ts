import { describe, expect, it } from 'vitest';
import { parseEdufestArgs } from './args';
import { EDUFEST_COMMANDS, listCommands } from './catalog';
import { parseSettingAssignments, UsageError } from './catalog-core';
import { LIMIT_BOUNDS, parseNet } from './catalog-ops';
import { parseEndsAt } from './catalog-votes';
import { toApiError } from './client';
import { cleanReason, planMutation, retryHint } from './guard';
import { renderTimeline } from './incident';
import { parseTokenResponse } from './login';
import { detectAnomalies, type StatusSnapshot, totalVotes } from './status';
import { normalizeOrigin, resolveTarget } from './targets';

const ok = <T>(data: T) => ({ ok: true as const, data });

function snapshot(overrides: Partial<StatusSnapshot> = {}): StatusSnapshot {
  return {
    at: 60_000,
    target: 'local',
    health: ok({
      shards: { total: 32, reachable: 32 },
      errorRate15m: 0,
      version: { id: 'v1' },
    }),
    settings: ok({ settings: { open: true } }),
    votes: ok({ locked: false }),
    mix: ok({ total: 1 }),
    window: ok({
      effective: { phase: 'open', accepting: true, closesAt: 100, now: 50 },
    }),
    monitor: ok({ booths: [{ booth: 'b01', votes: 10 }] }),
    ...overrides,
  };
}

describe('strict arguments', () => {
  it('never lets a boolean flag take the next positional', () => {
    expect(parseEdufestArgs(['votes', 'revoke', '--yes', 'b01'])).toEqual({
      flags: { yes: true },
      positionals: ['votes', 'revoke', 'b01'],
    });
  });
  it('refuses unknown, repeated, empty and valued-boolean flags', () => {
    expect(() => parseEdufestArgs(['--force'])).toThrow(UsageError);
    expect(() => parseEdufestArgs(['--yes', '--yes'])).toThrow(/twice/u);
    expect(() => parseEdufestArgs(['--reason'])).toThrow(/value/u);
    expect(() => parseEdufestArgs(['--reason', '--yes'])).toThrow(/value/u);
    expect(() => parseEdufestArgs(['--yes=no'])).toThrow(/does not take/u);
  });
});

describe('mutation planning', () => {
  it('requires a meaningful, bounded reason and strips control characters', () => {
    expect(() => planMutation({ destructive: false }, {}, 'local')).toThrow(
      /--reason/u
    );
    expect(() =>
      planMutation({ destructive: false }, { reason: 'short' }, 'local')
    ).toThrow(/--reason/u);
    expect(() =>
      planMutation({ destructive: false }, { reason: 'x'.repeat(201) }, 'local')
    ).toThrow(/200/u);
    expect(cleanReason('ban\u001b[31m spammer\n now')).toBe(
      'ban [31m spammer now'
    );
  });
  it('flags destructive changes for confirmation unless --yes or --dry-run', () => {
    const reason = 'spam wave in hall';
    expect(
      planMutation({ destructive: true }, { reason }, 'local').needsConfirmation
    ).toBe(true);
    expect(
      planMutation({ destructive: true }, { reason, yes: true }, 'local')
        .needsConfirmation
    ).toBe(false);
    expect(
      planMutation({ destructive: true }, { reason, 'dry-run': true }, 'local')
        .needsConfirmation
    ).toBe(false);
  });
  it('production changes need --confirm-production, dry runs do not', () => {
    const reason = 'spam wave in hall';
    expect(() =>
      planMutation({ destructive: false }, { reason }, 'production')
    ).toThrow(/confirm-production/u);
    expect(
      planMutation(
        { destructive: false },
        { reason, 'dry-run': true },
        'production'
      ).dryRun
    ).toBe(true);
    expect(
      planMutation(
        { destructive: false },
        { reason, 'confirm-production': true },
        'production'
      ).dryRun
    ).toBe(false);
  });
  it('accepts only UUID request ids and builds a safe retry hint', () => {
    const reason = 'spam wave in hall';
    expect(() =>
      planMutation(
        { destructive: false },
        { reason, 'request-id': 'abc' },
        'local'
      )
    ).toThrow(/UUID/u);
    const id = '11111111-2222-4333-8444-555555555555';
    expect(
      planMutation(
        { destructive: false },
        { reason, 'request-id': id },
        'local'
      ).requestId
    ).toBe(id);
    expect(
      retryHint(['votes', 'close', '--request-id', 'old', '--yes'], id)
    ).toBe(
      `Retry safely with the same id: ttr edufest votes close --yes --request-id ${id}`
    );
  });
});

describe('command catalog', () => {
  it('has one definition per command and an owner for every unserved one', () => {
    const keys = EDUFEST_COMMANDS.map(
      (command) => `${command.group} ${command.action}`
    );
    expect(new Set(keys).size).toBe(keys.length);
    for (const command of EDUFEST_COMMANDS) {
      if (command.availability === 'pending')
        expect(command.owner).toBeTruthy();
      expect(command.summary.length).toBeGreaterThan(10);
    }
    expect(listCommands().length).toBe(EDUFEST_COMMANDS.length);
  });
  it('validates networks to the ranges the Hall blocks', () => {
    expect(parseNet('203.0.113.0/24')).toBe('203.0.113.0/24');
    expect(parseNet('203.0.113.7/32')).toBe('203.0.113.7/32');
    expect(parseNet('2001:DB8:1::/48')).toBe('2001:db8:1::/48');
    expect(parseNet('2001:db8:1:2::/64')).toBe('2001:db8:1:2::/64');
    for (const bad of [
      '0.0.0.0/0',
      '10.0.0.0/8',
      '203.0.113.5/24',
      '999.0.0.0/24',
      '2001:db8::/32',
      '2001:db8:1::/64',
      '203.0.113.07/32',
      '203.0.113.7/16',
    ])
      expect(() => parseNet(bad)).toThrow(UsageError);
  });
  it('mirrors Hall limit clamps', () => {
    const limits = EDUFEST_COMMANDS.find(
      (command) => command.group === 'ops' && command.action === 'limits'
    )!;
    expect(
      limits.build!({ args: ['messageRatePerSec', '20'], flags: {} })
    ).toEqual({ key: 'messageRatePerSec', value: 20 });
    expect(
      limits.build!({ args: ['voteRatePerSec', 'default'], flags: {} })
    ).toEqual({ key: 'voteRatePerSec', value: null });
    expect(() =>
      limits.build!({ args: ['messageRatePerSec', '61'], flags: {} })
    ).toThrow(/5 to 60/u);
    expect(() => limits.build!({ args: ['unknown', '1'], flags: {} })).toThrow(
      /Unknown limit/u
    );
    expect(Object.keys(LIMIT_BOUNDS)).toHaveLength(7);
    expect(() =>
      limits.build!({ args: ['guestVoteNetCap', '40'], flags: {} })
    ).toThrow(/Unknown limit/u);
  });
  it('looks players up by exactly one of name or sid', () => {
    const lookup = EDUFEST_COMMANDS.find(
      (command) => command.group === 'players' && command.action === 'lookup'
    )!;
    expect(lookup.build!({ args: [], flags: { name: 'Alice' } })).toEqual({
      name: 'Alice',
    });
    expect(() => lookup.build!({ args: [], flags: {} })).toThrow(
      /--name or --sid/u
    );
    expect(() =>
      lookup.build!({ args: [], flags: { name: 'Alice', sid: 'g:alice' } })
    ).toThrow(/--name or --sid/u);
    expect(() =>
      parseEdufestArgs(['players', 'lookup', '--net', '203.0.113.0/24'])
    ).toThrow(UsageError);
  });
  it('types Hall settings and refuses unknown keys', () => {
    expect(
      parseSettingAssignments([
        'open=off',
        'guestVoteNetCap=40',
        'ballotMode=combined',
      ])
    ).toEqual({ open: false, guestVoteNetCap: 40, ballotMode: 'combined' });
    expect(() => parseSettingAssignments(['admin=true'])).toThrow(
      /Unknown setting/u
    );
    expect(() => parseSettingAssignments(['open=yes'])).toThrow(UsageError);
  });
  it('parses close times as absolute or relative future times', () => {
    expect(parseEndsAt('+30', 1_000)).toBe(1_000 + 30 * 60_000);
    expect(() => parseEndsAt('2000-01-01T00:00:00Z', Date.now())).toThrow(
      /future/u
    );
  });
  it('booth ids and revoke confirmations come from the same value', () => {
    const revoke = EDUFEST_COMMANDS.find(
      (command) => command.group === 'votes' && command.action === 'revoke'
    )!;
    expect(revoke.build!({ args: ['b07'], flags: {} })).toEqual({
      booth: 'b07',
      confirmation: 'b07',
    });
    expect(() => revoke.build!({ args: ['booth7'], flags: {} })).toThrow(
      UsageError
    );
  });
});

describe('server errors', () => {
  it('maps auth, conflicts and limits to actionable codes', () => {
    expect(toApiError(401, null).code).toBe('unauthenticated');
    expect(toApiError(404, { error: 'not_found' }).code).toBe('forbidden');
    expect(toApiError(409, { error: 'idempotency_conflict' }).code).toBe(
      'idempotency_conflict'
    );
    expect(toApiError(409, { error: 'approval_required' }).code).toBe(
      'approval_required'
    );
    expect(toApiError(429, null, '12').retryAfterSeconds).toBe(12);
    expect(toApiError(503, null).code).toBe('server');
    expect(toApiError(401, { error: 'unauthorized' }).message).toMatch(
      /not an EduFest organiser/u
    );
    expect(toApiError(400, { error: 'invalid_grant' }).code).toBe(
      'unauthenticated'
    );
    expect(toApiError(408, { error: 'request_timeout' }).message).toMatch(
      /Retry/u
    );
    expect(toApiError(403, { error: 'cli_read_only' }).code).toBe('read_only');
  });
});

describe('targets and tokens', () => {
  it('keeps production fixed and other targets off the production origin', () => {
    expect(resolveTarget({ target: 'production' }, {}).baseUrl).toBe(
      'https://ieeai.net'
    );
    expect(() =>
      resolveTarget(
        { target: 'production', 'base-url': 'https://evil.example' },
        {}
      )
    ).toThrow();
    expect(() => resolveTarget({ target: 'rehearsal' }, {})).toThrow(
      /No approved rehearsal origin/u
    );
    expect(() =>
      resolveTarget({ target: 'local', 'base-url': 'https://ieeai.net' }, {})
    ).toThrow(/HTTP loopback/u);
    for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
      const origin = `http://${host}:9876`;
      expect(resolveTarget({ 'base-url': origin }, {}).baseUrl).toBe(origin);
    }
    expect(() =>
      resolveTarget(
        { target: 'rehearsal', 'base-url': 'https://example.test' },
        {}
      )
    ).toThrow(/No approved rehearsal origin/u);
    expect(() => normalizeOrigin('http://example.com')).toThrow(/HTTPS/u);
    expect(() => normalizeOrigin('https://user:pw@example.com')).toThrow(
      /credentials/u
    );
  });
  it('caps token lifetime at 12 hours and rejects malformed tokens', () => {
    const now = 1_000_000;
    const token = 'a'.repeat(43);
    expect(
      parseTokenResponse({ token, expiresAt: now + 48 * 3_600_000 }, now)
        .expiresAt
    ).toBe(now + 12 * 3_600_000);
    expect(() =>
      parseTokenResponse({ token: 'short', expiresAt: now + 1 }, now)
    ).toThrow();
    expect(() =>
      parseTokenResponse({ token, expiresAt: now - 1 }, now)
    ).toThrow(/expired/u);
  });
});

describe('anomaly detection', () => {
  it('is quiet for a healthy snapshot', () => {
    expect(detectAnomalies(snapshot())).toEqual([]);
  });
  it('flags unreachable shards, closed hall, stuck window and unreadable services', () => {
    const messages = detectAnomalies(
      snapshot({
        health: ok({
          shards: { total: 32, reachable: 30 },
          errorRate15m: 0.05,
        }),
        settings: ok({ settings: { open: false } }),
        window: ok({
          effective: { phase: 'open', accepting: false, closesAt: 10, now: 50 },
        }),
        votes: { ok: false, error: 'HTTP 503' },
      })
    )
      .map((anomaly) => anomaly.message)
      .join('\n');
    expect(messages).toMatch(/2 of 32 player shards/u);
    expect(messages).toMatch(/error rate 5.0%/u);
    expect(messages).toMatch(/Hall is closed/u);
    expect(messages).toMatch(/not accepting/u);
    expect(messages).toMatch(/past its close time/u);
    expect(messages).toMatch(/votes unreadable/u);
  });
  it('flags vote surges, falling counts and version changes between reads', () => {
    const before = snapshot({ at: 0 });
    const surge = snapshot({
      at: 60_000,
      monitor: ok({ booths: [{ booth: 'b01', votes: 1_000 }] }),
      health: ok({
        shards: { total: 32, reachable: 32 },
        version: { id: 'v2' },
      }),
    });
    const messages = detectAnomalies(surge, before)
      .map((anomaly) => anomaly.message)
      .join('\n');
    expect(messages).toMatch(/vote rate 990\/min/u);
    expect(messages).toMatch(/v1 -> v2/u);
    const drop = snapshot({
      at: 60_000,
      monitor: ok({ booths: [{ booth: 'b01', votes: 3 }] }),
    });
    expect(detectAnomalies(drop, before).map((a) => a.message)).toContain(
      'counted votes went down between reads'
    );
  });
  it('reads totals from either a total or per-booth rows', () => {
    expect(totalVotes({ total: 5 })).toBe(5);
    expect(totalVotes({ booths: { b01: 2, b02: 3 } })).toBe(5);
    expect(totalVotes({ booths: [{ count: 1 }, { votes: 2 }] })).toBe(3);
    expect(totalVotes({ booths: [{ other: 1 }] })).toBeUndefined();
  });
});

it('keeps repeated pipes and line breaks in a single timeline cell', () => {
  const at = '2026-12-03T12:00:00.000Z';
  const markdown = renderTimeline('inc_fixture', [
    { at, source: 'incident', text: 'A | B | C\r\nD' },
  ]);

  expect(markdown.split('\n').slice(4)).toEqual([
    `| ${at} | incident | A &#124; B &#124; C D |`,
  ]);
});
