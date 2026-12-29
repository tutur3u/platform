import { readHiveBox, type HiveCrypto } from './hive-reader';

export interface GuestRecord {
  readonly product: string;
  readonly id: string;
  /** Keep the original JSON. Unknown fields can exceed JS number precision. */
  readonly raw: string;
}

type Snapshot =
  | { status: 'unreadable' }
  | { status: 'ready'; records: readonly GuestRecord[] };

/** A partial box can contain records that a later frame deletes. */
export function readGuestSnapshot(
  file: Uint8Array,
  key: Uint8Array,
  crypto: HiveCrypto
): Snapshot {
  if (key.length !== 32) return { status: 'unreadable' };
  const box = readHiveBox(file, key, crypto);
  if (box.damagedAt !== null) return { status: 'unreadable' };

  const records: GuestRecord[] = [];
  for (const [name, raw] of box.entries) {
    if (typeof name !== 'string' || typeof raw !== 'string') {
      return { status: 'unreadable' };
    }
    // Flutter prefixes the product with its UTF-16 length. Both the product
    // and the document ID can contain colons. The box key owns the ID.
    const first = name.indexOf(':');
    const prefix = name.slice(0, first);
    const length = Number(prefix);
    const end = first + 1 + length;
    if (
      first < 1 ||
      !Number.isSafeInteger(length) ||
      length < 1 ||
      String(length) !== prefix ||
      name[end] !== ':' ||
      end + 1 >= name.length
    ) {
      return { status: 'unreadable' };
    }
    try {
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return { status: 'unreadable' };
      }
    } catch {
      return { status: 'unreadable' };
    }
    records.push({
      product: name.slice(first + 1, end),
      id: name.slice(end + 1),
      raw,
    });
  }
  return { status: 'ready', records };
}
