import { DurableObject } from 'cloudflare:workers';
import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import {
  asQaLoopbackOrigin,
  dashboardRelayPreparePath,
  dashboardRelaySocketPath,
  type DashboardRelayOutcome,
  type DashboardRelayPreparation,
  relayAttemptDigest,
  relayPreparationSchema,
  relayProofHeader,
  relaySetupTimeoutMs,
  signRelayProof,
  verifyRelayProof,
} from '../../src/lib/live/dashboard-relay-protocol';
import {
  LIVE_MODELS,
  PREFERRED_FLASH_LIVE_MODEL,
} from '../../src/lib/live/model-ids';
import { establishProvider } from './provider';

type Env = Omit<Cloudflare.Env, 'STARTS'> & {
  STARTS: DurableObjectNamespace<DashboardLiveQaStart>;
};

type Attempt = {
  digest: string;
  model: DashboardRelayPreparation['model'];
  outcome?: DashboardRelayOutcome;
  claimed?: true;
};

type Start = {
  actorId: string;
  origin: string;
  expiresAt: number;
  attempts: Attempt[];
};

const MAX_FRAME_BYTES = 1024 * 1024;
const MAX_SESSION_CLIENT_BYTES = 24 * MAX_FRAME_BYTES;
const CLAIM_WINDOW_MS = 20_000;

function response(payload: unknown, status = 200) {
  return Response.json(payload, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

function closeQuietly(socket: WebSocket, code = 1000) {
  try {
    socket.close(code);
  } catch {}
}

function textOf(data: string | ArrayBuffer) {
  return typeof data === 'string' ? data : new TextDecoder().decode(data);
}

export class DashboardLiveQaStart extends DurableObject<Env> {
  private upstream: WebSocket | null = null;
  private downstream: WebSocket | null = null;

  async prepare(
    input: DashboardRelayPreparation
  ): Promise<DashboardRelayOutcome> {
    const attempt = await relayAttemptDigest(input);
    const failed = { status: 'failed', attempt } as const;
    const selected = await this.ctx.storage.transaction(async (txn) => {
      let start = await txn.get<Start>('start');
      if (!start) {
        start = {
          actorId: input.actorId,
          origin: input.origin,
          expiresAt: input.expiresAt,
          attempts: [],
        };
      }
      if (
        start.actorId !== input.actorId ||
        start.origin !== input.origin ||
        start.expiresAt !== input.expiresAt ||
        start.expiresAt <= Date.now()
      )
        return { kind: 'blocked' } as const;
      const prior = start.attempts.find((entry) => entry.digest === attempt);
      if (prior) {
        if (prior.claimed || !prior.outcome)
          return { kind: 'blocked' } as const;
        if (
          prior.outcome.status === 'ready' &&
          this.upstream?.readyState !== WebSocket.OPEN
        )
          return { kind: 'blocked' } as const;
        return { kind: 'replay', outcome: prior.outcome } as const;
      }
      const first = start.attempts[0];
      if (
        first &&
        (start.attempts.length !== 1 ||
          first.model !== PREFERRED_FLASH_LIVE_MODEL ||
          first.outcome?.status !== 'model_denied' ||
          input.model !== LIVE_MODELS.flash)
      )
        return { kind: 'blocked' } as const;
      start.attempts.push({ digest: attempt, model: input.model });
      await txn.put('start', start);
      await txn.setAlarm(start.expiresAt);
      return { kind: 'start' } as const;
    });
    if (selected.kind === 'replay') return selected.outcome;
    if (selected.kind === 'blocked') return failed;

    const setup = await establishProvider(input);
    const payload: DashboardRelayOutcome =
      setup.status === 'ready'
        ? {
            status: 'ready',
            attempt,
            token: `${input.mintId}.${crypto.randomUUID()}`,
          }
        : { status: setup.status, attempt };
    const saved = await this.ctx.storage
      .transaction(async (txn) => {
        const start = await txn.get<Start>('start');
        const pending = start?.attempts.find(
          (entry) => entry.digest === attempt
        );
        if (
          !start ||
          !pending ||
          pending.outcome ||
          start.expiresAt <= Date.now()
        )
          return false;
        pending.outcome = payload;
        await txn.put('start', start);
        if (payload.status === 'ready')
          await txn.setAlarm(
            Math.min(start.expiresAt, Date.now() + CLAIM_WINDOW_MS)
          );
        return true;
      })
      .catch(() => false);
    if (!saved) {
      if (setup.status === 'ready') closeQuietly(setup.socket);
      return failed;
    }
    if (setup.status === 'ready') this.upstream = setup.socket;
    return payload;
  }

  async fetch(request: Request) {
    const upstream = this.upstream;
    const token = new URL(request.url).searchParams.get('key');
    const origin = request.headers.get('origin');
    if (
      !upstream ||
      upstream.readyState !== WebSocket.OPEN ||
      !token ||
      !origin
    )
      return response({ error: 'Live start unavailable' }, 403);

    const model = await this.ctx.storage.transaction(async (txn) => {
      const start = await txn.get<Start>('start');
      const attempt = start?.attempts.find(
        (entry) =>
          entry.outcome?.status === 'ready' && entry.outcome.token === token
      );
      if (
        !start ||
        !attempt ||
        attempt.claimed ||
        start.origin !== origin ||
        start.expiresAt <= Date.now()
      )
        return null;
      attempt.claimed = true;
      await txn.put('start', start);
      await txn.setAlarm(start.expiresAt);
      return attempt.model;
    });
    if (!model) return response({ error: 'Live start unavailable' }, 403);
    if (upstream.readyState !== WebSocket.OPEN)
      return response({ error: 'Live provider disconnected' }, 503);

    const pair = new WebSocketPair();
    const downstream = pair[1];
    this.downstream = downstream;
    downstream.binaryType = 'arraybuffer';
    downstream.accept();
    let clientReady = false;
    let clientBytes = 0;
    const end = (code = 1000) => {
      closeQuietly(upstream, code);
      closeQuietly(downstream, code);
    };
    const setupTimer = setTimeout(() => end(1008), 5000);
    downstream.addEventListener('message', (event) => {
      try {
        const data: string | ArrayBuffer = event.data;
        const length =
          typeof data === 'string'
            ? new TextEncoder().encode(data).length
            : data.byteLength;
        clientBytes += length;
        if (length > MAX_FRAME_BYTES || clientBytes > MAX_SESSION_CLIENT_BYTES)
          return end(1009);
        if (!clientReady) {
          const claimed = JSON.parse(textOf(data))?.setup?.model;
          if (claimed !== model && claimed !== `models/${model}`)
            return end(1008);
          clientReady = true;
          clearTimeout(setupTimer);
          downstream.send('{"setupComplete":{}}');
          return;
        }
        upstream.send(data);
      } catch {
        end(1011);
      }
    });
    upstream.addEventListener('message', (event) => {
      if (!clientReady) return end(1011);
      try {
        downstream.send(event.data);
      } catch {
        end(1011);
      }
    });
    for (const socket of [downstream, upstream]) {
      socket.addEventListener('close', () => {
        clearTimeout(setupTimer);
        end();
      });
      socket.addEventListener('error', () => end(1011));
    }
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async alarm() {
    if (this.upstream) closeQuietly(this.upstream);
    if (this.downstream) closeQuietly(this.downstream);
    this.upstream = null;
    this.downstream = null;
    await this.ctx.storage.deleteAll();
  }
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    if (!asQaLoopbackOrigin(url.origin))
      return response({ error: 'Unavailable' }, 404);
    if (
      url.pathname === dashboardRelaySocketPath &&
      request.method === 'GET' &&
      request.headers.get('Upgrade')?.toLowerCase() === 'websocket'
    ) {
      const key = url.searchParams.get('key');
      const mintId = key?.match(/^([a-f0-9-]{36})\.[a-f0-9-]{36}$/u)?.[1];
      if (!mintId) return response({ error: 'Unavailable' }, 404);
      return env.STARTS.getByName(mintId).fetch(request);
    }
    if (url.pathname !== dashboardRelayPreparePath || request.method !== 'POST')
      return response({ error: 'Unavailable' }, 404);
    const secret = env.WEB_LIVE_QA_RELAY_KEY;
    const proof = request.headers.get(relayProofHeader);
    if (!secret || secret.length < 32 || !proof)
      return response({ error: 'Unavailable' }, 403);

    const bytes = await readBoundedResponseBytes({
      response: new Response(request.body),
      maxBytes: 4096,
      signal: AbortSignal.timeout(1000),
    }).catch(() => null);
    if (!bytes) return response({ error: 'Invalid startup request' }, 400);
    const body = new TextDecoder().decode(bytes);
    if (!(await verifyRelayProof(secret, 'request', body, proof)))
      return response({ error: 'Unavailable' }, 403);
    let decoded: unknown;
    try {
      decoded = JSON.parse(body);
    } catch {
      return response({ error: 'Invalid startup request' }, 400);
    }
    const input = relayPreparationSchema.safeParse(decoded);
    const now = Date.now();
    if (
      !input.success ||
      asQaLoopbackOrigin(input.data.origin) !== input.data.origin ||
      input.data.proofExpiresAt <= now ||
      input.data.proofExpiresAt > now + relaySetupTimeoutMs + 2000 ||
      input.data.expiresAt <= now ||
      input.data.expiresAt > now + 300000
    )
      return response({ error: 'Invalid startup request' }, 400);

    const outcome = await env.STARTS.getByName(input.data.mintId).prepare(
      input.data
    );
    const result = JSON.stringify(outcome);
    return new Response(result, {
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        [relayProofHeader]: await signRelayProof(secret, 'outcome', result),
      },
    });
  },
} satisfies ExportedHandler<Env>;
