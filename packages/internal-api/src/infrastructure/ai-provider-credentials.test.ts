import { describe, expect, it, vi } from 'vitest';
import {
  listAiProviderCredentialEvents,
  listAiProviderCredentials,
  normalizeAiProviderCredentialMutationResult,
  runAiProviderCredentialAction,
} from './ai-provider-credentials';

function jsonFetch(body: unknown) {
  return vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      headers: { 'Content-Type': 'application/json' },
    })
  );
}

function options(fetchMock: ReturnType<typeof vi.fn>) {
  return {
    baseUrl: 'https://web.test',
    fetch: fetchMock as unknown as typeof fetch,
  };
}

const summary = {
  createdAt: '2026-11-29T00:00:00.000Z',
  displayName: 'Vertex',
  epoch: 3,
  id: 'c1',
  isDefault: true,
  lastVerifiedAt: '2026-11-29T00:00:00.000Z',
  provider: 'google_vertex',
  revision: 4,
  rotatedAt: null,
  secretRevision: 2,
  status: 'active',
  updatedAt: '2026-11-29T00:00:00.000Z',
};

describe('AI provider credential internal API', () => {
  it('copies documented metadata and slots, dropping extra and unknown fields', async () => {
    const fetchMock = jsonFetch({
      data: [
        { ...summary, ciphertext: 'never', keyHint: 'never' },
        { ...summary, id: 'c2', provider: 'google' },
        { ...summary, id: 'c3', status: 'deleted' },
      ],
      nextCursor: '',
      slots: [
        {
          defaultCredentialId: null,
          epoch: 5,
          managed: true,
          provider: 'anthropic',
          wrappedDek: 'never',
        },
        { epoch: 1, managed: false, provider: 'vertex' },
      ],
    });

    const page = await listAiProviderCredentials({}, options(fetchMock));

    expect(page).toEqual({
      data: [summary],
      nextCursor: undefined,
      slots: [
        {
          defaultCredentialId: null,
          epoch: 5,
          managed: true,
          provider: 'anthropic',
        },
      ],
    });
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe(
      'https://web.test/api/v1/infrastructure/ai/provider-credentials'
    );
  });

  it('treats a response without slots as having no reported slots', async () => {
    const page = await listAiProviderCredentials(
      { cursor: 'next' },
      options(jsonFetch({ data: [summary], nextCursor: 'after' }))
    );
    expect(page.slots).toEqual([]);
    expect(page.nextCursor).toBe('after');
  });

  it('hydrates normalized audit fields and keeps unknown values visible', async () => {
    const fetchMock = jsonFetch({
      data: [
        {
          actorUserId: 'u1',
          id: 'op1',
          occurredAt: '2026-11-29T01:00:00.000Z',
          operation: 'set_default',
          outcome: 'success',
          providerEpoch: 2,
          requestFingerprint: 'never',
          revision: 3,
        },
        {
          id: 'op2',
          operation: 'purge',
          outcome: 'exploded',
          providerEpoch: -1,
          revision: 1.5,
        },
        { operation: 'verify' },
      ],
    });

    const page = await listAiProviderCredentialEvents(
      'c/1',
      {},
      options(fetchMock)
    );

    expect(page.data).toEqual([
      {
        actorUserId: 'u1',
        id: 'op1',
        occurredAt: '2026-11-29T01:00:00.000Z',
        operation: 'set_default',
        outcome: 'success',
        providerEpoch: 2,
        revision: 3,
      },
      {
        actorUserId: null,
        id: 'op2',
        occurredAt: '',
        operation: 'unknown',
        outcome: 'unknown',
        providerEpoch: null,
        revision: null,
      },
    ]);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe(
      'https://web.test/api/v1/infrastructure/ai/provider-credentials/c%2F1/events'
    );
  });

  it('sends the slot guard with an idempotency key and types the outcome', async () => {
    const fetchMock = jsonFetch({
      data: {
        epoch: 6,
        outcome: 'rejected',
        replayed: false,
        revision: 9,
        secretRevision: 2,
      },
    });

    const result = await runAiProviderCredentialAction(
      'c1',
      'verify',
      { expectedEpoch: 5, expectedRevision: 8 },
      'op-key',
      options(fetchMock)
    );

    expect(result).toEqual({
      epoch: 6,
      outcome: 'rejected',
      replayed: false,
      revision: 9,
      secretRevision: 2,
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://web.test/api/v1/infrastructure/ai/provider-credentials/c1/verify'
    );
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      expectedEpoch: 5,
      expectedRevision: 8,
    });
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('op-key');
  });

  it('maps an unrecognized mutation outcome to unknown, never success', () => {
    expect(
      normalizeAiProviderCredentialMutationResult({ outcome: 'ok' }).outcome
    ).toBe('unknown');
    expect(normalizeAiProviderCredentialMutationResult(null)).toEqual({
      epoch: 0,
      outcome: 'unknown',
      replayed: false,
      revision: 0,
      secretRevision: 0,
    });
  });
});
