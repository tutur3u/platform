// @vitest-environment node
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { ExternalProjectDeliveryPayload } from '@tuturuuu/types';
import { describe, expect, it } from 'vitest';
import {
  PUBLICATION_EVENT_LIMIT_BYTES,
  PUBLICATION_EVENT_MAX_BYTES,
  publicationEventPayload,
  storedJsonBytes,
} from './publication-event-payload';

/** Text that gzip shrinks by about half; the same on every run. */
function noise(length: number) {
  let text = '';
  for (let i = 0; text.length < length; i++)
    text += createHash('sha512').update(String(i)).digest('hex');
  return text.slice(0, length);
}

function site(text: string, others = 0) {
  const entry = (id: string, body: string) => ({
    id,
    profile_data: { body },
    assets: [],
    blocks: [],
  });
  return {
    workspaceId: 'test-workspace',
    canonicalProjectId: 'test-project',
    adapter: 'custom',
    generatedAt: '2026-12-24T00:00:00.000Z',
    revision: 'r1',
    profileData: { name: 'Site' },
    loadingData: null,
    collections: [
      { id: 'empty', entries: [entry('elsewhere', 'x')] },
      {
        id: 'pages',
        entries: [
          entry('own', text),
          ...Array.from({ length: others }, (_, i) =>
            entry(`other-${i}`, 'x'.repeat(10_000))
          ),
        ],
      },
    ],
  } as unknown as ExternalProjectDeliveryPayload;
}

const ownCollections = (payload: ExternalProjectDeliveryPayload) =>
  JSON.stringify([
    {
      ...payload.collections[1],
      entries: payload.collections[1]?.entries.slice(0, 1),
    },
  ]);

describe('publication event payload', () => {
  it('keeps the entry as it is, and no other, on a site above the limit', () => {
    const payload = site('short text', 40);
    expect(storedJsonBytes(payload)).toBeGreaterThan(
      PUBLICATION_EVENT_MAX_BYTES
    );
    const stored = publicationEventPayload(payload, 'own');
    expect(JSON.stringify(stored.collections)).toBe(ownCollections(payload));
    expect(stored).not.toHaveProperty('snapshot');
  });

  it('compresses an entry that is too large, and gives it back unchanged', () => {
    const payload = site('A long story, told: slowly. ü '.repeat(20_000));
    const stored = publicationEventPayload(payload, 'own');
    expect(storedJsonBytes(stored)).toBeLessThanOrEqual(
      PUBLICATION_EVENT_MAX_BYTES
    );
    expect(stored.collections).toEqual([]);
    expect(stored.profileData).toEqual({ name: 'Site' });
    const { snapshot } = stored;
    if (snapshot?.encoding !== 'gzip-base64')
      throw new Error('expected a compressed snapshot');
    const text = gunzipSync(Buffer.from(snapshot.data, 'base64')).toString();
    expect(text).toBe(ownCollections(payload));
    expect(snapshot.bytes).toBe(Buffer.byteLength(text));
  });

  it('keeps the size and digest of an entry too large even when compressed', () => {
    const payload = {
      ...site(noise(800_000)),
      relationDefinitions: [{ label: noise(300_000) }],
    } as unknown as ExternalProjectDeliveryPayload;
    const stored = publicationEventPayload(payload, 'own');
    const text = ownCollections(payload);
    expect(stored.collections).toEqual([]);
    expect(stored.profileData).toEqual({ name: 'Site' });
    expect(storedJsonBytes(stored)).toBeLessThan(2_000);
    expect(stored.snapshot).toEqual({
      encoding: 'omitted',
      bytes: Buffer.byteLength(text),
      sha256: createHash('sha256').update(text).digest('hex'),
    });
  });

  it('stays under the limit at every size around each step', () => {
    const encodings = new Set<string>();
    for (let length = 240_000; length <= 440_000; length += 8_000) {
      const stored = publicationEventPayload(site(noise(length)), 'own');
      expect(storedJsonBytes(stored)).toBeLessThan(
        PUBLICATION_EVENT_LIMIT_BYTES
      );
      encodings.add(stored.snapshot?.encoding ?? 'plain');
    }
    expect([...encodings]).toEqual(['plain', 'gzip-base64', 'omitted']);
  });

  it('counts the spaces PostgreSQL adds and the bytes of each character', () => {
    // As jsonb::text: {"a": [1, 2], "b": "ü"}
    expect(storedJsonBytes({ a: [1, 2], b: 'ü' })).toBe(
      Buffer.byteLength('{"a": [1, 2], "b": "ü"}')
    );
  });
});
