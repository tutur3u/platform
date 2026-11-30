import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('../../call/lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  },
}));

import { authorizeMeetAiCreditSource } from './meet-ai-credit-source';
import {
  eligibleMeetAiModels,
  orderMeetAiCandidates,
} from './meet-ai-model-choice';

const host = 'host-workspace';
const person = 'viewer';
const alternate = 'alternate-workspace';
const authority = {
  personalWorkspace: async (userId: string) =>
    userId === person ? 'viewer-personal' : null,
  canAdministerCredits: async (userId: string, wsId: string) =>
    userId === person && wsId === alternate,
};

describe('Meet credit source authorization', () => {
  it('keeps the authoritative hosting workspace as the default', async () => {
    await expect(
      authorizeMeetAiCreditSource(
        { kind: 'host_workspace' },
        'participant',
        host,
        authority
      )
    ).resolves.toBe(host);
  });

  it('resolves only the settings authorizer’s personal plan', async () => {
    await expect(
      authorizeMeetAiCreditSource({ kind: 'personal' }, person, host, authority)
    ).resolves.toBe('viewer-personal');
    await expect(
      authorizeMeetAiCreditSource(
        { kind: 'personal' },
        'participant',
        host,
        authority
      )
    ).rejects.toMatchObject({ status: 403, code: 'credit_source_revoked' });
  });

  it('rejects a target the authorizer does not administer', async () => {
    const source = { kind: 'workspace', workspaceId: alternate } as const;
    await expect(
      authorizeMeetAiCreditSource(source, person, host, authority)
    ).resolves.toBe(alternate);
    await expect(
      authorizeMeetAiCreditSource(source, 'participant', host, authority)
    ).rejects.toMatchObject({ status: 403, code: 'credit_source_revoked' });
    await expect(
      authorizeMeetAiCreditSource(source, person, host, {
        ...authority,
        canAdministerCredits: async () => false,
      })
    ).rejects.toMatchObject({ status: 403, code: 'credit_source_revoked' });
  });
});

const model = (
  id: string,
  inputPricePerToken: number,
  contextWindow: number
) => ({
  id,
  name: id,
  providerModelId: id,
  inputPricePerToken,
  outputPricePerToken: 0.005,
  cacheReadPricePerToken: null,
  contextWindow,
  outputLimit: 8192,
  tieredPricing: false,
});

describe('Meet model selection', () => {
  const eligible = [
    model('small-cheap', 0.0001, 40_100),
    model('larger-cheap', 0.001, 500_000),
    model('large-premium', 0.003, 500_000),
    { ...model('unknown-tier', 0.00001, 500_000), tieredPricing: true },
  ];

  it('uses the cheapest verified candidate that meets each task budget', () => {
    expect(orderMeetAiCandidates(eligible, 'chat').map(({ id }) => id)).toEqual(
      ['small-cheap', 'larger-cheap']
    );
    expect(
      eligibleMeetAiModels(eligible, 'transcription_notes').map(({ id }) => id)
    ).toEqual(['larger-cheap', 'large-premium']);
    expect(eligibleMeetAiModels(eligible, 'chat', 500_000)).toEqual([]);
  });

  it('preserves a selected eligible model and leaves at most one fallback', () => {
    expect(
      orderMeetAiCandidates(eligible, 'summary', 'large-premium').map(
        ({ id }) => id
      )
    ).toEqual(['large-premium', 'larger-cheap']);
    expect(() =>
      orderMeetAiCandidates(eligible, 'transcription_notes', 'small-cheap')
    ).toThrow(expect.objectContaining({ code: 'model_not_on_plan' }));
  });
});
