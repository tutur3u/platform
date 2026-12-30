/**
 * Writes and reads the store in which the Flutter app keeps changes that a
 * signed-in person made offline: an encrypted Hive 2 box with one map per
 * change, as `PendingMutationRecord.toJson` in
 * apps/mobile/lib/core/cache/pending_mutation_record.dart builds it.
 */
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import { crc32 } from 'node:zlib';
import { readHiveBox } from '../../apps/mobile-react-native/src/flutter-upgrade/hive-reader.ts';

const sha256 = (data) => createHash('sha256').update(data).digest();

/** What `NoteRepository.createWithContent` queues for a new note. */
export function offlineNote(userId, title, now = new Date()) {
  const noteId = randomUUID();
  const workspaceId = randomUUID();
  return {
    id: randomUUID(),
    feature: 'notes',
    method: 'POST',
    path: `/api/v1/workspaces/${workspaceId}/notes`,
    createdAt: now.toISOString(),
    userId,
    workspaceId,
    payload: { id: noteId, title, content: { type: 'doc', content: [] } },
    optimisticPatch: { entityId: noteId },
    attemptCount: 0,
    lastError: null,
    status: 'queued',
    replaySafe: true,
    requiredReferences: [],
    acknowledgedServerId: null,
    acknowledgedData: null,
    acknowledgedWrite: false,
    acknowledgedDeletedId: null,
    dependencyIssue: null,
  };
}

const uint32 = (value) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
};

/** Hive's type byte and value; only the types that a change is made of. */
function hiveValue(value) {
  if (value === null) return Buffer.from([0]);
  if (Number.isInteger(value)) {
    const bytes = Buffer.alloc(9);
    bytes[0] = 1;
    bytes.writeDoubleLE(value, 1);
    return bytes;
  }
  if (typeof value === 'boolean') return Buffer.from([3, value ? 1 : 0]);
  if (typeof value === 'string') {
    const text = Buffer.from(value);
    return Buffer.concat([Buffer.from([4]), uint32(text.length), text]);
  }
  if (Array.isArray(value)) {
    return Buffer.concat([
      Buffer.from([10]),
      uint32(value.length),
      ...value.map(hiveValue),
    ]);
  }
  if (typeof value !== 'object') throw new Error(`No Hive type for ${value}.`);
  const entries = Object.entries(value);
  return Buffer.concat([
    Buffer.from([11]),
    uint32(entries.length),
    ...entries.flat().map(hiveValue),
  ]);
}

/** A box with one frame per change: length, key, IV and ciphertext, checksum. */
export function sealChanges(key, changes) {
  const seed = crc32(sha256(key));
  return Buffer.concat(
    changes.map((change) => {
      const iv = randomBytes(16);
      const cipher = createCipheriv('aes-256-cbc', key, iv);
      const name = Buffer.from(change.id);
      const content = Buffer.concat([
        Buffer.from([1, name.length]),
        name,
        iv,
        cipher.update(hiveValue(change)),
        cipher.final(),
      ]);
      const frame = Buffer.concat([uint32(content.length + 8), content]);
      return Buffer.concat([frame, uint32(crc32(frame, seed))]);
    })
  );
}

const plain = (value) => {
  if (value instanceof Map) {
    return Object.fromEntries([...value].map(([k, v]) => [k, plain(v)]));
  }
  return Array.isArray(value) ? value.map(plain) : value;
};

/** Reads the box with the reader that the React Native app is tested with. */
export function openChanges(key, file) {
  const { entries, damagedAt } = readHiveBox(file, key, {
    sha256,
    decryptAesCbc(secret, iv, data) {
      const decipher = createDecipheriv('aes-256-cbc', secret, iv);
      return Buffer.concat([decipher.update(data), decipher.final()]);
    },
  });
  if (damagedAt !== null) throw new Error(`Damaged at byte ${damagedAt}.`);
  return [...entries.values()].map(plain);
}
