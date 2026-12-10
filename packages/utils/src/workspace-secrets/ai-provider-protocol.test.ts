// @vitest-environment node
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AI_BYOK_ROLLOUT_DEADLINE,
  allowsWorkspaceAiProviderKeys,
} from './ai-provider-protocol';

// The real pin names real workspaces, so the gate runs against a fixture pin.
const approval = vi.hoisted(() => ({
  cohortSha256: '',
  cohortSize: 2,
  expiresAt: '2026-12-12T11:00:00Z',
}));
vi.mock('./ai-byok-approval', async (original) => ({
  ...(await original<typeof import('./ai-byok-approval')>()),
  AI_BYOK_APPROVAL: approval,
}));

const WS = '39120000-0000-4000-8000-0000000000b1';
const PEER = '39120000-0000-4000-8000-0000000000b9';
const OTHER = '39120000-0000-4000-8000-0000000000b7';
const digest = (ids: string[]) =>
  createHash('sha256')
    .update([...ids].sort().join(','))
    .digest('hex');
const env = (allowlist: string, expiresAt = '2026-12-12T11:00:00Z') => ({
  AI_BYOK_ENABLED: 'true',
  AI_BYOK_WORKSPACE_ALLOWLIST: allowlist,
  AI_BYOK_ALLOWLIST_EXPIRES_AT: expiresAt,
});
const cohort = `${WS},${PEER}`;
const before = Date.parse('2026-12-11T00:00:00Z');

beforeEach(() => {
  approval.cohortSha256 = digest([WS, PEER]);
});

describe('allowsWorkspaceAiProviderKeys cohort', () => {
  it('pins the approved two-workspace cohort', async () => {
    const actual =
      await vi.importActual<typeof import('./ai-byok-approval')>(
        './ai-byok-approval'
      );
    expect(actual.AI_BYOK_APPROVAL).toEqual({
      cohortSha256:
        '83454948f8e439837e0435621c0de7fabae1a05182df7c4340f27bed7ddfe53d',
      cohortSize: 2,
      expiresAt: '2026-12-12T11:00:00Z',
    });
  });

  it.each([
    cohort,
    `${PEER},${WS}`,
    ` ${PEER.toUpperCase()} , ${WS.toUpperCase()} `,
  ])('admits each member of the approved cohort', (allowlist) => {
    for (const member of [WS, PEER, WS.toUpperCase()]) {
      expect(
        allowsWorkspaceAiProviderKeys(env(allowlist), member, before)
      ).toBe(true);
    }
  });

  it('refuses a cohort of the approved size with another member', () => {
    for (const workspace of [WS, OTHER]) {
      expect(
        allowsWorkspaceAiProviderKeys(env(`${WS},${OTHER}`), workspace, before)
      ).toBe(false);
    }
  });

  it.each([WS, `${cohort},${OTHER}`, `${cohort},${PEER}`, `${cohort},`])(
    'refuses a cohort of another size',
    (allowlist) => {
      expect(allowsWorkspaceAiProviderKeys(env(allowlist), WS, before)).toBe(
        false
      );
    }
  );

  it.each([[[WS]], [[WS, PEER, OTHER]]])(
    'checks the size even when the digest matches',
    (ids) => {
      approval.cohortSha256 = digest(ids);
      expect(
        allowsWorkspaceAiProviderKeys(env(ids.join(',')), WS, before)
      ).toBe(false);
    }
  );

  it('refuses a workspace outside the approved cohort', () => {
    expect(allowsWorkspaceAiProviderKeys(env(cohort), OTHER, before)).toBe(
      false
    );
  });
});

describe('allowsWorkspaceAiProviderKeys rollout deadline', () => {
  it('ends at 12 December 2026 11:00 UTC', () => {
    expect(AI_BYOK_ROLLOUT_DEADLINE).toBe('2026-12-12T11:00:00Z');
  });

  it('admits a grant that ends exactly at the deadline', () => {
    expect(allowsWorkspaceAiProviderKeys(env(cohort), WS, before)).toBe(true);
  });

  it('refuses a grant that outlasts the deadline', () => {
    expect(
      allowsWorkspaceAiProviderKeys(
        env(cohort, '2026-12-12T11:00:01Z'),
        WS,
        before
      )
    ).toBe(false);
  });

  // An unparseable date compares false both ways, so only the finite-date check
  // refuses it.
  it.each(['', 'not-a-date', '2026-13-45T99:00:00Z'])(
    'refuses the approved cohort with the unreadable expiry %j',
    (expiry) => {
      expect(
        allowsWorkspaceAiProviderKeys(env(cohort, expiry), WS, before)
      ).toBe(false);
    }
  );

  it('refuses once the grant has expired', () => {
    expect(
      allowsWorkspaceAiProviderKeys(
        env(cohort),
        WS,
        Date.parse('2026-12-12T11:00:00Z')
      )
    ).toBe(false);
  });

  it('refuses with the flag off', () => {
    expect(
      allowsWorkspaceAiProviderKeys(
        { ...env(cohort), AI_BYOK_ENABLED: 'false' },
        WS,
        before
      )
    ).toBe(false);
  });
});
