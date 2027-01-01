import { z } from 'zod';
import { desktopSession } from '@/lib/desktop/provider-session';

const Remove = z.strictObject({ installId: z.uuid() });
const Report = Remove.extend({
  channel: z.enum(['stable', 'nightly', 'canary']),
  version: z
    .string()
    .max(20)
    .regex(/^\d+\.\d+\.\d+$/),
  build: z.int().positive(),
});
const deletion = Remove.transform(({ installId }) => ({
  p_install_id: installId,
}));
const report = Report.transform(({ installId, channel, version, build }) => ({
  p_install_id: installId,
  p_channel: channel,
  p_version: version,
  p_build: build,
}));
const headers = { 'Cache-Control': 'private, no-store' };
const refuse = (status: number, code: string) =>
  Response.json({ code, error: code }, { status, headers });

async function payload(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(1024);
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value.length + length > bytes.length) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    bytes.set(value, length);
    length += value.length;
  }
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length))
  );
}

async function write(request: Request) {
  if (
    request.method !== 'DELETE' &&
    process.env.DESKTOP_CANARY_ACCESS_ENABLED !== 'true'
  )
    return refuse(404, 'off');
  if (new URL(request.url).search) return refuse(400, 'invalid');
  try {
    const session = await desktopSession(request, false);
    if (typeof session === 'number')
      return session === 503
        ? refuse(503, 'unavailable')
        : refuse(401, 'sign_in');
    const body = await payload(request).catch(() => null);
    const input =
      request.method === 'DELETE'
        ? deletion.safeParse(body)
        : report.safeParse(body);
    if (!input.success) return refuse(400, 'invalid');
    if (!session.valid()) return refuse(401, 'sign_in');
    const { error } = await session.db.rpc('canary_report', {
      p_user_id: session.userId,
      ...input.data,
    });
    if (error?.code === 'PT429') return refuse(429, 'rate_limited');
    if (error)
      return error.code === '42501'
        ? refuse(401, 'sign_in')
        : refuse(503, 'unavailable');
    return new Response(null, { status: 204, headers });
  } catch {
    return refuse(503, 'unavailable');
  }
}
export const POST = write;
export const DELETE = write;
