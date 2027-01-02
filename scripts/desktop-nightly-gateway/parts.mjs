// Takes a file of up to 300 MB in parts. They are joined beside the real place,
// and the real file then appears in one write that replaces nothing.
import { hex, isFile, MAX_APP, need, readBody, readJson } from './requests.mjs';

/** Every part but the last has this size. A Worker holds one at a time. */
export const PART = 32 * 1024 * 1024;
const MAX_PARTS = Math.ceil(MAX_APP / PART);
const UPLOAD = /^[\x21-\x7e]{1,1024}$/u;

/** Each run has a place of its own, which the bucket empties after a day. */
const placeOf = ({ run }, { key }) =>
  `incoming/${run}/${key.slice('fixed/'.length)}`;

/** Whether exactly this file is stored. Another one under its name stays. */
export async function isThere({ bucket, digestOf }, { key, size, sha256 }) {
  const there = await bucket.head(key);
  if (!there) return false;
  const sum =
    there.customMetadata?.sha256 ??
    (await digestOf((await bucket.get(key)).body));
  need(there.size === size && sum === sha256, 409, 'other-file');
  return true;
}

/** `file` is what the signing run recorded: a caller can announce no other. */
export async function start(context, file, request) {
  const { size, sha256, ...rest } = await readJson(request, ['size', 'sha256']);
  need(isFile({ size, sha256, ...rest }), 400, 'file');
  need(size === file.size && sha256 === file.sha256, 409, 'other-than-signed');
  if (await isThere(context, file)) return { there: true };
  const { uploadId } = await context.bucket.createMultipartUpload(
    placeOf(context, file)
  );
  return { there: false, upload: uploadId, part: context.partSize };
}

export async function part(context, file, number, request) {
  const { bucket, partSize } = context;
  const upload = request.headers.get('X-Upload') ?? '';
  need(UPLOAD.test(upload) && number <= MAX_PARTS, 400, 'part');
  const bytes = await readBody(request, partSize);
  need(
    hex(await crypto.subtle.digest('SHA-256', bytes)) ===
      request.headers.get('X-Part-Sha256'),
    400,
    'checksum'
  );
  const { etag } = await bucket
    .resumeMultipartUpload(placeOf(context, file), upload)
    .uploadPart(number, bytes);
  return { partNumber: number, etag };
}

export async function complete(context, file, request) {
  const { bucket, partSize, digestOf } = context;
  const { upload, parts } = await readJson(request, ['upload', 'parts']);
  const { key, size, sha256, type } = file;
  need(
    UPLOAD.test(upload ?? '') &&
      Array.isArray(parts) &&
      parts.length === Math.ceil(size / partSize) &&
      parts.length <= MAX_PARTS &&
      parts.every(
        (one, index) =>
          one?.partNumber === index + 1 && typeof one.etag === 'string'
      ),
    400,
    'parts'
  );
  if (await isThere(context, file)) return { stored: size };
  const place = placeOf(context, file);
  // A repeated request finds the parts joined already.
  const failure = await bucket
    .resumeMultipartUpload(place, upload)
    .complete(parts.map(({ partNumber, etag }) => ({ partNumber, etag })))
    .then(
      () => null,
      (error) => error
    );
  const joined = await bucket.get(place);
  if (!joined) throw failure ?? new Error('The joined file is gone');
  need(joined.size === size, 409, 'size');
  let stored = null;
  let error;
  try {
    stored = await bucket.put(key, joined.body, {
      onlyIf: new Headers({ 'If-None-Match': '*' }),
      sha256,
      httpMetadata: { contentType: type },
      customMetadata: { sha256 },
    });
  } catch (reason) {
    error = reason;
  }
  if (stored) return { stored: size };
  // Another run was faster. Only the same file is as good.
  if (await isThere(context, file)) return { stored: size };
  // R2 refuses a wrong checksum with the same kind of error as a broken line.
  const again = await bucket.get(place);
  need(again && (await digestOf(again.body)) === sha256, 409, 'checksum');
  throw error ?? new Error('The file was not written');
}
