import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { ExternalProjectDeliveryPayload } from '@tuturuuu/types';

/** The database refuses a stored event payload above this many bytes. */
export const PUBLICATION_EVENT_LIMIT_BYTES = 262_144;

/** Leaves room for numbers PostgreSQL writes out longer, such as 1e-7. */
export const PUBLICATION_EVENT_MAX_BYTES = PUBLICATION_EVENT_LIMIT_BYTES - 4096;

/** Stands in for the entry when it is too large to store as it is. */
export type PublicationEventSnapshot = {
  /** Size and SHA-256 of the JSON text of `collections` before compression. */
  bytes: number;
  sha256: string;
} & (
  | { encoding: 'gzip-base64'; data: string }
  /** Too large even when compressed: only the size and digest are kept. */
  | { encoding: 'omitted' }
);

export type PublicationEventPayload = ExternalProjectDeliveryPayload & {
  snapshot?: PublicationEventSnapshot;
};

/**
 * An upper estimate of the value's size as `jsonb::text`, which writes a space
 * after every separator. Commas and colons inside strings are counted too.
 */
export function storedJsonBytes(value: unknown) {
  const text = JSON.stringify(value);
  return Buffer.byteLength(text) + (text.match(/[,:]/g)?.length ?? 0);
}

/**
 * What a publish event stores: the delivery payload with only the event's own
 * entry in it, never the whole site. An entry that does not fit is stored
 * compressed, and one that does not fit then either is stored as its size and
 * digest, so the size of the content never blocks a publish.
 */
export function publicationEventPayload(
  payload: ExternalProjectDeliveryPayload,
  entryId: string
): PublicationEventPayload {
  const own: PublicationEventPayload = {
    ...payload,
    collections: payload.collections.flatMap((collection) => {
      const entries = collection.entries.filter(({ id }) => id === entryId);
      return entries.length > 0 ? [{ ...collection, entries }] : [];
    }),
    loadingData: null,
  };
  if (storedJsonBytes(own) <= PUBLICATION_EVENT_MAX_BYTES) return own;

  const text = JSON.stringify(own.collections);
  const summary = {
    bytes: Buffer.byteLength(text),
    sha256: createHash('sha256').update(text).digest('hex'),
  };
  const compressed: PublicationEventPayload = {
    ...own,
    collections: [],
    snapshot: {
      ...summary,
      encoding: 'gzip-base64',
      data: gzipSync(text).toString('base64'),
    },
  };
  return storedJsonBytes(compressed) <= PUBLICATION_EVENT_MAX_BYTES
    ? compressed
    : {
        ...compressed,
        relationDefinitions: undefined,
        snapshot: { ...summary, encoding: 'omitted' },
      };
}
