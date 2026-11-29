import { z } from 'zod';

const root = 'https://showcase.ieeai.net/edufest';
const count = z.int().nonnegative();
const traffic = z.object({ joins: count, peak: count });
const alert = z.boolean().nullable();
const schemas = {
  live: z.object({
    open: z.boolean(),
    online: count,
    rooms: count,
    traffic,
    insightsEnabled: z.boolean(),
  }),
  traffic,
  anomalies: z.object({
    votes5m: count,
    maxQrNetworkVotes5m: count,
    moderation5m: count.nullable(),
    saturatedRooms: count,
    requests15m: count,
    errorRate15m: z.number().min(0).max(1).nullable(),
    alerts: z.object({
      voteVelocity: z.boolean(),
      networkCluster: z.boolean(),
      moderationSurge: alert,
      roomSaturation: z.boolean(),
      errorRate: alert,
    }),
  }),
};
const observation = z.object({
  view: z.enum(['live', 'traffic', 'anomalies']),
  range: z.enum(['24h', '3d', '1w', '2w', '1m', 'all']),
  pii: z.literal(false),
  at: count,
  since: count,
});
const players = z.object({
  players: z
    .array(
      z.object({
        name: z
          .string()
          .min(1)
          .max(256)
          .regex(/^[^\p{Cc}\p{Cf}]+$/u),
        removed: z.boolean(),
        signedIn: z.boolean(),
      })
    )
    .max(10_100),
});
const credential = /^[\x21-\x7e]{1,512}$/u;
const cookie = /^[A-Za-z0-9._~-]{1,4096}$/u;

async function readJson(
  response: Response,
  maxBytes: number
): Promise<unknown> {
  if (
    response.status !== 200 ||
    !response.body ||
    !/^application\/json(?:\s*;|$)/iu.test(
      response.headers.get('content-type') ?? ''
    ) ||
    Number(response.headers.get('content-length')) > maxBytes
  ) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Invalid showcase response.');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let body = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new Error('Invalid showcase response.');
      body += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function readEdufestStats(
  args: string[],
  usage: string,
  env = process.env,
  transport: (url: string, init: RequestInit) => Promise<Response> = fetch
) {
  const names = args.length === 1 && args[0] === 'names';
  const query = observation.pick({ view: true, range: true }).safeParse({
    view: args[0],
    range: args.length === 1 ? '24h' : args[2],
  });
  if (
    !names &&
    (!query.success ||
      (args.length !== 1 && (args.length !== 3 || args[1] !== '--range')))
  ) {
    throw new Error(usage);
  }

  const session = env.TTR_EDUFEST_ADMIN_SESSION ?? '';
  const proof = env.TTR_EDUFEST_ADMIN_PROOF ?? '';
  const token = env.TTR_EDUFEST_OBS_TOKEN ?? '';
  if (
    names
      ? !cookie.test(session) || !cookie.test(proof)
      : !credential.test(token)
  ) {
    throw new Error(
      names
        ? 'An EduFest organiser session and proof are required.'
        : 'Set TTR_EDUFEST_OBS_TOKEN to the EduFest staff read credential.'
    );
  }

  const params = query.success ? query.data : null;
  const path = params
    ? `/api/obs/${params.view}?range=${params.range}&pii=0`
    : '/api/hall/main/admin/players';
  try {
    const response = await transport(root + path, {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
      headers: names
        ? { Cookie: `ef_admin=${session}; ef_admin_up=${proof}` }
        : { Authorization: `Bearer ${token}` },
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      return {
        source: 'edufest-showcase',
        status: 'unavailable',
        httpStatus: response.status,
      };
    }
    const data = await readJson(response, names ? 4 * 1024 * 1024 : 32 * 1024);
    if (!params) {
      const { players: rows } = players.parse(data);
      return {
        source: 'edufest-showcase',
        view: 'names',
        names: rows
          .filter((row) => row.signedIn && !row.removed)
          .map((row) => row.name),
      };
    }
    const meta = observation.parse(data);
    if (
      meta.view !== params.view ||
      meta.range !== params.range ||
      meta.since > meta.at
    ) {
      throw new Error('Mismatched showcase response.');
    }
    return {
      source: 'edufest-showcase',
      ...meta,
      ...schemas[meta.view].parse(data),
    };
  } catch {
    throw new Error('Unable to read EduFest showcase stats.');
  }
}
