// Makes the S3 access of a short-lived key look like the bucket of a Worker, so
// that a release by hand goes through the same rules as one by a workflow.
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { buffer } from 'node:stream/consumers';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** `call` is what `bucket` of ../lumen-packs/upload.mjs returns. */
export function handBucket(call) {
  const ask = async (method, key) => {
    const response = await call(method, key);
    if (response.status === 404) return null;
    if (response.status !== 200)
      throw new Error(`${method} ${key} failed with ${response.status}`);
    const sum = response.headers.get('x-amz-meta-sha256');
    return {
      size: Number(response.headers.get('content-length')),
      httpEtag: response.headers.get('etag'),
      customMetadata: sum ? { sha256: sum } : {},
      body: response.body,
      text: () => response.text(),
    };
  };
  return {
    get: (key) => ask('GET', key),
    head: (key) => ask('HEAD', key),
    async put(key, value, { onlyIf, sha256, httpMetadata, customMetadata }) {
      const bytes =
        typeof value === 'string' ? Buffer.from(value) : await buffer(value);
      if (sha256 && digest(bytes) !== sha256)
        throw new Error(`${key}: another file`);
      const condition = ['if-match', 'if-none-match'].flatMap((name) => {
        const wanted = onlyIf?.get(name);
        return wanted ? [[name, wanted]] : [];
      });
      // Nothing is ever written without saying what may be there.
      if (condition.length !== 1) throw new Error(`${key}: no condition`);
      const { status } = await call(
        'PUT',
        key,
        {
          ...Object.fromEntries(condition),
          'content-type': httpMetadata.contentType,
          ...(customMetadata && { 'x-amz-meta-sha256': customMetadata.sha256 }),
        },
        bytes
      );
      if (status === 200) return {};
      // 409 is the lock, or another write at the same moment.
      if ([409, 412].includes(status)) return null;
      throw new Error(`PUT ${key} failed with ${status}`);
    },
  };
}

export async function digestInNode(stream) {
  const whole = createHash('sha256');
  for await (const chunk of stream) whole.update(chunk);
  return whole.digest('hex');
}

/** Stores one recorded file in one write, which replaces nothing. */
export async function putFile(bucket, file, path) {
  const { key, type, sha256 } = file;
  const made = await bucket.put(key, createReadStream(path), {
    onlyIf: new Headers({ 'If-None-Match': '*' }),
    sha256,
    httpMetadata: { contentType: type },
    customMetadata: { sha256 },
  });
  return made ? 'uploaded' : 'there';
}
