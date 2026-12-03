type BodySource = Pick<Request, 'body' | 'headers'>;

export type BoundedBody =
  | { kind: 'ok'; text: string }
  | { kind: 'too-large' }
  | { kind: 'invalid' };

/**
 * Read strict UTF-8 up to `limit` bytes. A missing or understated
 * Content-Length cannot buffer the rest: the stream is cancelled as soon as
 * one byte past the cap has been observed.
 */
export async function readBoundedBody(
  source: BodySource,
  limit: number
): Promise<BoundedBody> {
  const { body, headers } = source;
  if (Number(headers.get('content-length')) > limit) {
    void body?.cancel().catch(() => undefined);
    return { kind: 'too-large' };
  }
  if (!body) return { kind: 'ok', text: '' };

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) {
        void reader.cancel().catch(() => undefined);
        return { kind: 'too-large' };
      }
      chunks.push(value);
    }
  } catch {
    void reader.cancel().catch(() => undefined);
    return { kind: 'invalid' };
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return {
      kind: 'ok',
      text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        bytes
      ),
    };
  } catch {
    return { kind: 'invalid' };
  }
}
