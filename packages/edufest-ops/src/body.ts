type BodySource = Pick<Request, 'body' | 'headers'>;

type BodyRead =
  | { kind: 'ok'; text: string }
  | { kind: 'too-large' }
  | { kind: 'invalid' };

/** Read strict UTF-8 within the decoded HTTP body byte budget. */
export async function readBoundedBody(
  source: BodySource,
  limit: number
): Promise<BodyRead> {
  const { body, headers } = source;
  if (Number(headers.get('content-length')) > limit) {
    void body?.cancel().catch(() => undefined);
    return { kind: 'too-large' };
  }
  if (!body) return { kind: 'ok', text: '' };

  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let length = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return { kind: 'ok', text: text + decoder.decode() };
      length += value.byteLength;
      if (length > limit) {
        void reader.cancel().catch(() => undefined);
        return { kind: 'too-large' };
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    void reader.cancel().catch(() => undefined);
    return { kind: 'invalid' };
  } finally {
    reader.releaseLock();
  }
}
