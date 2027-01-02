// A bucket in memory that behaves as R2 does for the calls of the gateway.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buffer } from 'node:stream/consumers';

export const sha256 = (bytes) =>
  createHash('sha256').update(bytes).digest('hex');

export function memoryBucket() {
  const objects = new Map();
  const uploads = new Map();
  const writes = [];
  let count = 0;
  // As in R2, the same bytes have the same ETag again.
  const etag = (bytes) => `"${createHash('md5').update(bytes).digest('hex')}"`;
  const store = (key, bytes, customMetadata = {}) => {
    const object = { bytes, size: bytes.length, httpEtag: etag(bytes) };
    writes.push(key);
    objects.set(key, { ...object, customMetadata });
    return object;
  };
  const answer = (object) =>
    object && {
      ...object,
      body: new Blob([object.bytes]).stream(),
      text: async () => String(object.bytes),
    };
  return {
    objects,
    writes,
    store,
    bucket: {
      get: async (key) => answer(objects.get(key)) ?? null,
      head: async (key) => objects.get(key) ?? null,
      async put(key, value, { onlyIf, sha256: wantedSum, customMetadata }) {
        const bytes =
          typeof value === 'string' || Buffer.isBuffer(value)
            ? Buffer.from(value)
            : await buffer(value);
        const there = objects.get(key);
        const wanted = onlyIf.get('If-Match');
        assert.ok(wanted || onlyIf.get('If-None-Match') === '*');
        if (wanted ? there?.httpEtag !== wanted : there) return null;
        if (wantedSum && sha256(bytes) !== wantedSum)
          throw new Error('put: the checksum did not match');
        return store(key, bytes, customMetadata);
      },
      async createMultipartUpload(key) {
        const uploadId = `upload-${++count}`;
        uploads.set(uploadId, { key, parts: new Map() });
        return { uploadId };
      },
      resumeMultipartUpload(key, id) {
        const upload = uploads.get(id);
        assert.equal(upload?.key, key);
        return {
          async uploadPart(number, bytes) {
            const made = { etag: etag(bytes), bytes: Buffer.from(bytes) };
            upload.parts.set(number, made);
            return { partNumber: number, etag: made.etag };
          },
          async complete(parts) {
            const bytes = parts.map(({ partNumber, etag: wanted }) => {
              const made = upload.parts.get(partNumber);
              assert.equal(made?.etag, wanted);
              return made.bytes;
            });
            uploads.delete(id);
            return store(key, Buffer.concat(bytes));
          },
        };
      },
    },
  };
}
