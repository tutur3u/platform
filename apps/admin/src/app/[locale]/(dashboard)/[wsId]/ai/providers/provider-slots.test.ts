import type {
  AiProviderCredentialListPage,
  AiProviderCredentialSummary,
} from '@tuturuuu/internal-api/infrastructure';
import { describe, expect, it } from 'vitest';
import {
  getProviderSlot,
  reconcileProviderCredentials,
} from './provider-slots';

function row(
  overrides: Partial<AiProviderCredentialSummary>
): AiProviderCredentialSummary {
  return {
    createdAt: '2026-11-29T00:00:00.000Z',
    displayName: 'Fixture',
    epoch: 0,
    id: 'row',
    isDefault: false,
    lastVerifiedAt: null,
    provider: 'openai',
    revision: 1,
    rotatedAt: null,
    secretRevision: 1,
    status: 'active',
    updatedAt: '2026-11-29T00:00:00.000Z',
    ...overrides,
  };
}

function page(
  data: AiProviderCredentialSummary[],
  slots: AiProviderCredentialListPage['slots'] = []
): AiProviderCredentialListPage {
  return { data, slots };
}

describe('reconcileProviderCredentials', () => {
  it('keeps each provider slot epoch separate instead of a collection maximum', () => {
    const { slots } = reconcileProviderCredentials([
      page([
        row({ epoch: 7, id: 'a', isDefault: true, provider: 'openai' }),
        row({ epoch: 2, id: 'b', provider: 'anthropic' }),
      ]),
    ]);
    expect(slots.openai.epoch).toBe(7);
    expect(slots.anthropic.epoch).toBe(2);
    expect(slots.google_ai_studio.epoch).toBe(0);
    expect(slots.google_vertex).toEqual({
      defaultCredentialId: null,
      epoch: 0,
      managed: false,
    });
  });

  it('uses an empty managed slot epoch even with no visible credential', () => {
    const { rows, slots } = reconcileProviderCredentials([
      page(
        [],
        [
          {
            defaultCredentialId: null,
            epoch: 4,
            managed: true,
            provider: 'google_vertex',
          },
        ]
      ),
    ]);
    expect(rows).toEqual([]);
    expect(slots.google_vertex).toEqual({
      defaultCredentialId: null,
      epoch: 4,
      managed: true,
    });
  });

  it('keeps a slot managed after its default is disabled', () => {
    const { rows, slots } = reconcileProviderCredentials([
      page(
        [row({ epoch: 3, id: 'a', provider: 'anthropic', status: 'disabled' })],
        [
          {
            defaultCredentialId: null,
            epoch: 3,
            managed: true,
            provider: 'anthropic',
          },
        ]
      ),
    ]);
    expect(slots.anthropic.managed).toBe(true);
    expect(slots.anthropic.defaultCredentialId).toBeNull();
    expect(rows[0]?.isDefault).toBe(false);
  });

  it('applies the newest slot epoch and default to rows from older pages', () => {
    const { rows, slots } = reconcileProviderCredentials([
      page([row({ epoch: 1, id: 'a', isDefault: true })]),
      page(
        [row({ epoch: 2, id: 'b' })],
        [
          {
            defaultCredentialId: 'b',
            epoch: 2,
            managed: true,
            provider: 'openai',
          },
        ]
      ),
    ]);
    expect(slots.openai).toEqual({
      defaultCredentialId: 'b',
      epoch: 2,
      managed: true,
    });
    expect(
      rows.map(({ epoch, id, isDefault }) => ({ epoch, id, isDefault }))
    ).toEqual([
      { epoch: 2, id: 'a', isDefault: false },
      { epoch: 2, id: 'b', isDefault: true },
    ]);
  });

  it('keeps the newest revision of a row repeated across pages', () => {
    const { rows } = reconcileProviderCredentials([
      page([row({ displayName: 'New', id: 'a', revision: 3 })]),
      page([row({ displayName: 'Old', id: 'a', revision: 2 })]),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.displayName).toBe('New');
  });

  it('falls back to an unmanaged zero-epoch slot', () => {
    expect(getProviderSlot({}, 'openai')).toEqual({
      defaultCredentialId: null,
      epoch: 0,
      managed: false,
    });
  });
});
