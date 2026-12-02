import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A contract fake of the ieeai-admin EduFest operations API (C-AUTH plus the
 * relayed Hall actions). It enforces the same rules the CLI relies on: bearer
 * tokens bound to a user, organiser-only access hidden behind 404, strict
 * envelopes, write idempotency on (actor, action, requestId) and revisioned
 * voting-window changes. Tests only; it never talks to a real Hall.
 */
export interface FakeUser {
  expiresAt: number;
  id: string;
  organiser: boolean;
  revoked?: boolean;
}

export interface FakeAdmin {
  calls: {
    action: string;
    actor: string;
    params: unknown;
    reason?: string;
    requestId?: string;
  }[];
  close: () => Promise<void>;
  loseNextWindowResponse: () => void;
  origin: string;
  windowWrites: string[];
  /**
   * Actions whoami advertises; undefined omits the field (an older relay).
   * `readOnly` refuses every bearer write with 403 cli_read_only.
   */
  relayed: { actions?: string[]; readOnly?: boolean };
  state: {
    ops: {
      blockedNets: { net: string; until: number; reason: string }[];
      kills: Record<string, boolean>;
      lockdown: string;
    };
    removed: Set<string>;
    settings: Record<string, unknown>;
    tokens: Map<string, FakeUser>;
    votes: Record<string, number>;
    window: {
      phase: 'before' | 'open' | 'closed';
      revision: number;
      closesAt: number;
      opensAt: number;
    };
  };
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const WRITE_ACTIONS = new Set([
  'players.remove',
  'players.reactions.set',
  'players.trusted.set',
  'moderation.edit',
  'moderation.whitelist.add',
  'moderation.whitelist.remove',
  'settings.update',
  'votes.revoke',
  'inperson.void',
  'posters.revert',
  'audio.revert',
  'ops.lockdown.set',
  'ops.kill.set',
  'net.block',
  'net.unblock',
  'players.kick',
  'booths.visibility.set',
]);
/** The relay copies the envelope reason into params for these Hall actions. */
const REASON_ACTIONS = new Set([
  'ops.lockdown.set',
  'ops.kill.set',
  'net.block',
  'net.unblock',
  'players.kick',
  'booths.visibility.set',
]);
const READ_ACTIONS = new Set([
  'health.read',
  'settings.read',
  'votes.status',
  'players.mix',
  'players.list',
  'audit.list',
  'moderation.list',
  'moderation.whitelist.list',
  'players.activity.timeline',
  'posters.list',
  'audio.list',
  'ops.state',
  'votes.tally',
]);

async function bodyText(request: IncomingMessage) {
  let text = '';
  for await (const chunk of request) text += chunk;
  return text;
}

async function body(request: IncomingMessage) {
  const text = await bodyText(request);
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

export async function startFakeAdmin(
  now: () => number = Date.now
): Promise<FakeAdmin> {
  const calls: FakeAdmin['calls'] = [];
  const windowWrites: string[] = [];
  let loseWindowResponse = false;
  const intents = new Map<string, { body: string; response: unknown }>();
  const audit: { at: number; actor: string; action: string; target: string }[] =
    [];
  const relayed: FakeAdmin['relayed'] = {
    actions: [...WRITE_ACTIONS, ...READ_ACTIONS, 'voting-window.write'].sort(),
  };
  const state: FakeAdmin['state'] = {
    ops: { blockedNets: [], kills: {}, lockdown: 'open' },
    removed: new Set(),
    settings: {
      open: true,
      reactions: true,
      roomSwitch: true,
      requireCode: false,
    },
    tokens: new Map(),
    votes: { b01: 10, b02: 4 },
    window: {
      phase: 'open',
      revision: 3,
      opensAt: now() - 60_000,
      closesAt: now() + 3_600_000,
    },
  };

  function handle(
    action: string,
    params: Record<string, unknown>,
    actor: string
  ) {
    if (action === 'health.read')
      return {
        shards: { total: 32, reachable: 32 },
        rooms: { open: 4 },
        errorRate15m: 0.001,
        errors15m: 1,
        version: { id: 'v-fake-1', tag: 'rehearsal' },
      };
    if (action === 'settings.read') return { settings: state.settings };
    if (action === 'votes.status') return { locked: false, pending: null };
    if (action === 'players.mix')
      return { total: 3, active15m: 2, removed: state.removed.size };
    if (action === 'players.list')
      return {
        players: [
          { sid: 'g:alice', name: 'Alice' },
          { sid: 'g:bob', name: 'Bob' },
        ].map((p) => ({ ...p, removed: state.removed.has(p.sid) })),
      };
    if (action === 'audit.list') return { rows: audit };
    if (action === 'settings.update') {
      Object.assign(state.settings, params);
      return { settings: state.settings };
    }
    if (action === 'players.remove') {
      const sid = String(params.sid);
      const names: Record<string, string> = {
        'g:alice': 'Alice',
        'g:bob': 'Bob',
      };
      if (!names[sid]) return { status: 404, error: 'player_not_found' };
      if (params.removed === true && params.confirmation !== names[sid])
        return { status: 400, error: 'confirmation_required' };
      if (params.removed === true) state.removed.add(sid);
      else state.removed.delete(sid);
      audit.push({
        at: now(),
        actor,
        action: params.removed ? 'ban' : 'unban',
        target: sid,
      });
      return { sid, removed: params.removed };
    }
    if (action === 'ops.state') return { ...state.ops, access: 'off' };
    if (action === 'ops.lockdown.set') {
      state.ops.lockdown = String(params.mode);
      return { ...state.ops, access: 'off' };
    }
    if (action === 'ops.kill.set') {
      state.ops.kills[String(params.feature)] = params.off === true;
      return { ...state.ops, access: 'off' };
    }
    if (action === 'net.block') {
      state.ops.blockedNets.push({
        net: String(params.net),
        until: now() + Number(params.minutes) * 60_000,
        reason: String(params.reason ?? ''),
      });
      return { ...state.ops, access: 'off' };
    }
    if (action === 'votes.tally') {
      const booths = Object.fromEntries(
        Object.entries(state.votes).map(([booth, count]) => [booth, { count }])
      );
      return {
        booths,
        total: Object.values(state.votes).reduce((a, b) => a + b, 0),
        checksum: 'fake',
        at: now(),
      };
    }
    if (action === 'votes.revoke' && typeof params.booth === 'string') {
      if (params.confirmation !== params.booth)
        return { status: 400, error: 'confirmation_required' };
      if (params.booth === 'ALL')
        for (const key of Object.keys(state.votes)) state.votes[key] = 0;
      else state.votes[params.booth] = 0;
      return { started: params.booth };
    }
    return { ok: true, action, params };
  }

  const server: Server = createServer(async (request, response) => {
    const send = (
      status: number,
      payload: unknown,
      headers: Record<string, string> = {}
    ) => {
      response.writeHead(status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        ...headers,
      });
      response.end(JSON.stringify(payload));
    };
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const token = /^Bearer (.+)$/u.exec(
      request.headers.authorization ?? ''
    )?.[1];
    const user = token ? state.tokens.get(token) : undefined;
    if (!user || user.revoked || user.expiresAt <= now())
      return send(401, { error: 'unauthorized' });
    // Non-organisers get the same answer as a bad token, so neither leaks.
    if (!user.organiser) return send(401, { error: 'unauthorized' });
    if (url.pathname === '/admin/api/cli/whoami' && request.method === 'GET')
      return send(200, {
        user: { id: user.id },
        role: 'organiser',
        level: 'platform',
        expiresAt: user.expiresAt,
        ...(relayed.actions ? { actions: relayed.actions } : {}),
      });
    if (url.pathname === '/admin/api/cli/revoke' && request.method === 'POST') {
      user.revoked = true;
      return send(200, { revoked: true });
    }
    if (
      url.pathname === '/admin/api/edufest/vote-monitor' &&
      request.method === 'GET'
    )
      return send(200, {
        booths: Object.entries(state.votes).map(([booth, votes]) => ({
          booth,
          votes,
        })),
      });
    if (
      url.pathname === '/admin/api/edufest/voting-window' &&
      request.method === 'POST'
    ) {
      const wire = await bodyText(request);
      const input = JSON.parse(wire) as Record<string, unknown>;
      const effective = {
        ...state.window,
        accepting: state.window.phase === 'open',
        enforced: true,
        now: now(),
      };
      if (input.op === 'status')
        return send(200, { revision: state.window.revision, effective });
      if (relayed.readOnly) return send(403, { error: 'cli_read_only' });
      if (!UUID.test(String(input.requestId)))
        return send(400, { error: 'bad_request' });
      windowWrites.push(wire);
      const key = JSON.stringify([user.id, 'voting-window', input.requestId]);
      const previous = intents.get(key);
      if (previous)
        return previous.body === wire
          ? send(200, previous.response)
          : send(409, { error: 'idempotency_conflict' });
      if (input.revision !== state.window.revision)
        return send(409, { error: 'revision_conflict' });
      if (input.op === 'close') state.window.phase = 'closed';
      else if (input.op === 'open_early') state.window.phase = 'open';
      else if (input.op === 'extend' && typeof input.endsAt === 'number')
        state.window.closesAt = input.endsAt;
      else return send(400, { error: 'bad_request' });
      state.window.revision++;
      const applied = {
        revision: state.window.revision,
        effective: { ...state.window },
      };
      intents.set(key, { body: wire, response: applied });
      if (loseWindowResponse) {
        loseWindowResponse = false;
        return response.destroy();
      }
      return send(200, applied);
    }
    if (
      url.pathname !== '/admin/api/edufest/action' ||
      request.method !== 'POST'
    )
      return send(404, { error: 'not_found' });
    const input = await body(request);
    const {
      action,
      params: raw = {},
      requestId,
      reason,
    } = input as {
      action: string;
      params?: Record<string, unknown>;
      requestId?: string;
      reason?: string;
    };
    if (
      reason !== undefined &&
      (typeof reason !== 'string' || reason.length < 8 || reason.length > 200)
    )
      return send(400, { error: 'bad_request' });
    if (relayed.readOnly && WRITE_ACTIONS.has(action))
      return send(403, { error: 'cli_read_only' });
    if (relayed.actions && !relayed.actions.includes(action))
      return send(400, { error: 'bad_request' });
    const params =
      REASON_ACTIONS.has(action) && reason ? { ...raw, reason } : raw;
    if (
      Object.keys(input).some(
        (key) => !['action', 'params', 'requestId', 'reason'].includes(key)
      )
    )
      return send(400, { error: 'bad_request' });
    const write = WRITE_ACTIONS.has(action);
    if (!write && !READ_ACTIONS.has(action))
      return send(400, { error: 'bad_request' });
    if (write && (typeof requestId !== 'string' || !UUID.test(requestId)))
      return send(400, { error: 'bad_request' });
    if (!write && requestId !== undefined)
      return send(400, { error: 'bad_request' });
    calls.push({ action, actor: user.id, params, reason, requestId });
    if (write) {
      const key = `${user.id}\n${action}\n${requestId}`;
      const fingerprint = JSON.stringify(params);
      const prior = intents.get(key);
      if (prior)
        return prior.body === fingerprint
          ? send(200, prior.response)
          : send(409, { error: 'idempotency_conflict' });
      const result = handle(action, params, user.id) as {
        status?: number;
        error?: string;
      };
      if (result.status) return send(result.status, { error: result.error });
      intents.set(key, { body: fingerprint, response: result });
      return send(200, result);
    }
    return send(200, handle(action, params, user.id));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    calls,
    loseNextWindowResponse: () => {
      loseWindowResponse = true;
    },
    windowWrites,
    relayed,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    origin: `http://127.0.0.1:${port}`,
    state,
  };
}
