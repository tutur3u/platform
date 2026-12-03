import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_LIVE_JOURNAL } from '../../features/live-assistant/context';
import { signLiveSession } from '../../features/live-assistant/token';
import { MeetLiveDurableObject } from './session';
import type { SavedSession } from './session-state';
import type { LiveEnvironment } from './storage';

const mocks = vi.hoisted(() => ({
  room: vi.fn(),
  connect: vi.fn(),
  finalize: vi.fn(),
  drain: vi.fn(),
  workspaceAccepted: true,
}));
vi.mock('./storage', async (load) => ({
  ...(await load<typeof import('./storage')>()),
  liveDatabase: async (_env: unknown, path: string) => {
    const workspaceId = '00000000-0000-4000-8000-000000000004';
    const ownerId = '00000000-0000-4000-8000-000000000002';
    const isWorkspace = path.startsWith('workspaces?');
    if (!isWorkspace && !mocks.workspaceAccepted) return [];
    return isWorkspace
      ? [
          {
            id: workspaceId,
            creator_id: ownerId,
            personal: true,
            deleted: false,
          },
        ]
      : [
          {
            ws_id: workspaceId,
            attested_by: ownerId,
            audience: 'adults-only',
            terms_version: '2026-11-29',
            attested_at: '2026-11-20T00:00:00Z',
          },
        ];
  },
}));
vi.mock('./room', () => ({ liveRoomCommand: mocks.room }));
vi.mock('./provider', () => ({
  connectLiveProvider: mocks.connect,
  drainLiveProvider: mocks.drain,
}));
vi.mock('./billing', async (load) => ({
  ...(await load<typeof import('./billing')>()),
  beginLiveBilling: vi.fn(async () => ({})),
}));
vi.mock('./usage-report', () => ({ reportLiveUsage: vi.fn() }));
vi.mock('./session-cleanup', () => ({ cleanupEndedLiveSession: vi.fn() }));
vi.mock('./finalize-billing', () => ({
  finalizeSessionBilling: mocks.finalize,
  settlePublicBillings: vi.fn(),
  closeEndedLiveSession: (
    ...args: [
      unknown,
      unknown,
      unknown,
      unknown,
      (task: Promise<unknown>) => void,
    ]
  ) => {
    args[4](Promise.resolve());
    return mocks.finalize();
  },
}));

const origin = 'https://meet.example.test';
const env = {
  MEET_AI_DISABLED: 'false',
  MEET_AI_PROTECTED_WORKSPACE_IDS: '00000000-0000-4000-8000-0000000000ee',
  MEET_REALTIME_TOKEN_SECRET: 'synthetic-test-secret',
  NEXT_PUBLIC_APP_URL: origin,
} as LiveEnvironment;
let now: number;
let sockets: TestSocket[];
class TestSocket extends EventTarget {
  static OPEN = 1;
  readyState = 1;
  accept = vi.fn();
  send = vi.fn();
  close = vi.fn();
  disconnect(code = 1006) {
    this.dispatchEvent(Object.assign(new Event('close'), { code }));
  }
}
function fixture(): SavedSession {
  return {
    claims: {
      audience: 'meet-live',
      sessionId: '00000000-0000-4000-8000-000000000001',
      ownerId: '00000000-0000-4000-8000-000000000002',
      meetingId: '00000000-0000-4000-8000-000000000003',
      billingWorkspaceId: '00000000-0000-4000-8000-000000000004',
      mode: 'personal',
      inputSource: 'private-microphone',
      workspaceAuthority: 'verified-personal',
      consentVersion: 'synthetic-v1',
      consentRevision: 1,
      expiresAt: now + 3600_000,
    },
    identity: {
      workspaceId: '00000000-0000-4000-8000-000000000004',
    } as SavedSession['identity'],
    timezone: 'UTC',
    sharedContext: '',
    journal: structuredClone(EMPTY_LIVE_JOURNAL),
    reviews: [],
    startedAt: now - 60_000,
  };
}
function continueChoice(saved: SavedSession) {
  return {
    choice: 'continue',
    accountId: saved.claims.ownerId,
    meetingId: saved.claims.meetingId,
    version: saved.claims.consentVersion,
    revision: saved.claims.consentRevision,
  };
}
function harness(saved = fixture()) {
  const data = new Map<string, unknown>([['session', structuredClone(saved)]]);
  const storage = {
    list: vi.fn(async () => new Map()),
    get: vi.fn(async (key: string) => structuredClone(data.get(key))),
    put: vi.fn(async (key: string, value: unknown) => {
      data.set(key, structuredClone(value));
    }),
    setAlarm: vi.fn(async (_deadline: number) => {}),
  };
  const pending: Promise<unknown>[] = [];
  let ready: Promise<unknown>;
  const state = {
    storage,
    blockConcurrencyWhile: (run: () => Promise<unknown>) => {
      ready = run();
    },
    waitUntil: (promise: Promise<unknown>) => pending.push(promise),
  } as unknown as DurableObjectState;
  const construct = async () => {
    const object = new MeetLiveDurableObject(state, env);
    await ready;
    return object;
  };
  return {
    construct,
    storage,
    saved: () => data.get('session') as SavedSession,
    drain: async () => {
      while (pending.length) await Promise.all(pending.splice(0));
    },
  };
}
function reconnect(
  object: MeetLiveDurableObject,
  saved: SavedSession,
  requestOrigin = origin
) {
  return object.fetch(
    new Request(`${origin}/socket`, {
      headers: {
        Origin: requestOrigin,
        Upgrade: 'websocket',
        'Sec-WebSocket-Protocol': `meet-live, auth.${signLiveSession(saved.claims, env.MEET_REALTIME_TOKEN_SECRET)}`,
      },
    })
  );
}
beforeEach(() => {
  now = 1_800_000_000_000;
  sockets = [];
  mocks.workspaceAccepted = true;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  mocks.room.mockReset();
  mocks.connect.mockReset().mockResolvedValue({
    close: vi.fn(),
    sendRealtimeInput: vi.fn(),
  });
  mocks.finalize.mockReset().mockResolvedValue(undefined);
  mocks.drain.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('WebSocket', TestSocket);
  vi.stubGlobal(
    'WebSocketPair',
    class {
      0 = new TestSocket();
      1 = new TestSocket();
      constructor() {
        sockets.push(this[1]);
      }
    }
  );
  const NativeResponse = Response;
  vi.stubGlobal(
    'Response',
    class extends NativeResponse {
      constructor(body?: BodyInit | null, init?: ResponseInit) {
        super(body, init?.status === 101 ? { status: 200 } : init);
        if (init?.status === 101)
          Object.defineProperty(this, 'status', { value: 101 });
      }
    }
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('durable disconnected recovery', () => {
  it('reconstructs a live session and preserves its cutoff across resets and early alarms', async () => {
    const h = harness();
    let object = await h.construct();
    const deadline = now + 30_000;
    expect(h.saved().disconnectedRecoveryDeadline).toBe(deadline);
    now += 10_000;
    object = await h.construct();
    await object.alarm();
    expect(h.saved().ended).not.toBe(true);
    expect(h.saved().disconnectedRecoveryDeadline).toBe(deadline);
    expect(h.storage.setAlarm).toHaveBeenLastCalledWith(deadline);
    expect(mocks.connect).not.toHaveBeenCalled();
    now = deadline;
    await object.alarm();
    await h.drain();
    expect(h.saved().ended).toBe(true);
    expect(mocks.finalize).toHaveBeenCalledTimes(1);
    const writes = h.storage.put.mock.calls.length;
    await (await h.construct()).alarm();
    expect(h.saved().disconnectedRecoveryDeadline).toBe(deadline);
    expect(h.storage.put.mock.calls.length).toBe(writes);
  });

  it('accepts the shared tuturuuu.com origin on the upgrade', async () => {
    const h = harness();
    const object = await h.construct();
    mocks.room.mockResolvedValue({ choice: continueChoice(h.saved()) });
    expect(
      (await reconnect(object, h.saved(), 'https://tuturuuu.com')).status
    ).toBe(101);
    expect(
      (await reconnect(object, h.saved(), 'https://evil.example')).status
    ).toBe(403);
  });

  it('survives an alarm before reconnect, then persists a fresh cutoff on abnormal close', async () => {
    const h = harness();
    const object = await h.construct();
    mocks.room.mockResolvedValue({ choice: continueChoice(h.saved()) });
    now += 1000;
    await object.alarm();
    expect((await reconnect(object, h.saved())).status).toBe(101);
    await h.drain();
    expect(h.saved().disconnectedRecoveryDeadline).toBeUndefined();
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    sockets[0]!.disconnect();
    await h.drain();
    const deadline = now + 30_000;
    expect(h.saved().disconnectedRecoveryDeadline).toBe(deadline);
    now += 1000;
    const reset = await h.construct();
    await reset.alarm();
    expect(h.saved().ended).not.toBe(true);
    expect(h.storage.setAlarm).toHaveBeenLastCalledWith(deadline);
    now = deadline;
    await reset.alarm();
    expect(h.saved().ended).toBe(true);
  });

  it.each(['missing', 'mute', 'revision', 'owner', 'meeting', 'version'])(
    'requires the server-recorded continue on resume: %s',
    async (change) => {
      const h = harness();
      const object = await h.construct();
      const choice = continueChoice(h.saved());
      if (change === 'mute') choice.choice = 'mute';
      if (change === 'revision') choice.revision = 2;
      if (change === 'owner') choice.accountId = 'other';
      if (change === 'meeting') choice.meetingId = 'other';
      if (change === 'version') choice.version = 'other';
      mocks.room.mockResolvedValue({
        choice: change === 'missing' ? null : choice,
      });
      await expect(reconnect(object, h.saved())).rejects.toThrow(
        'Private Mira choice is unavailable'
      );
      expect(mocks.connect).not.toHaveBeenCalled();
      expect(sockets).toHaveLength(0);
      expect(h.saved().disconnectedRecoveryDeadline).toBe(now + 30_000);
    }
  );

  it('keeps the eligibility kill switch on resume', async () => {
    const h = harness();
    const object = await h.construct();
    env.MEET_AI_DISABLED = 'true';
    try {
      expect((await reconnect(object, h.saved())).status).toBe(403);
      expect(mocks.connect).not.toHaveBeenCalled();
      expect(mocks.room).not.toHaveBeenCalled();
    } finally {
      env.MEET_AI_DISABLED = 'false';
    }
  });

  it('ends immediately on an intentional close', async () => {
    const h = harness();
    const object = await h.construct();
    mocks.room.mockResolvedValue({ choice: continueChoice(h.saved()) });
    await reconnect(object, h.saved());
    await h.drain();
    sockets[0]!.disconnect(1000);
    await h.drain();
    expect(h.saved().ended).toBe(true);
  });

  it('ends without retrying when workspace acceptance is withdrawn before connect', async () => {
    const h = harness();
    const object = await h.construct();
    const grant = { choice: continueChoice(h.saved()) };
    mocks.room.mockResolvedValueOnce(grant).mockImplementationOnce(async () => {
      mocks.workspaceAccepted = false;
      return grant;
    });
    h.storage.setAlarm.mockClear();

    expect((await reconnect(object, h.saved())).status).toBe(101);
    await h.drain();

    expect(h.saved().ended).toBe(true);
    expect(mocks.connect).not.toHaveBeenCalled();
    expect(h.storage.setAlarm).not.toHaveBeenCalled();
    expect(sockets[0]!.send).toHaveBeenCalledWith(
      expect.stringContaining('workspace_not_enabled')
    );
    expect(sockets[0]!.close).toHaveBeenCalledWith(1000, 'Session ended');
  });

  it('stops an active session on its next turn without sending that input upstream', async () => {
    const h = harness();
    const object = await h.construct();
    mocks.room.mockResolvedValue({ choice: continueChoice(h.saved()) });
    expect((await reconnect(object, h.saved())).status).toBe(101);
    await h.drain();
    const provider = await mocks.connect.mock.results[0]!.value;
    const workspaceId = h.saved().identity.workspaceId!;
    const gate = env as unknown as Record<string, string | undefined>;
    gate.MEET_AI_DISABLED_WORKSPACE_IDS = workspaceId;
    try {
      sockets[0]!.dispatchEvent(
        Object.assign(new Event('message'), {
          data: JSON.stringify({
            type: 'audio',
            data: 'AAAA',
            source: 'microphone',
            accountId: h.saved().claims.ownerId,
          }),
        })
      );
      await vi.waitFor(() => expect(h.saved().ended).toBe(true));
      await h.drain();
      // No audio and no end-of-stream signal after revocation; close only.
      expect(provider.sendRealtimeInput).not.toHaveBeenCalled();
      expect(mocks.drain).toHaveBeenCalledWith(provider, false);
      expect(mocks.finalize).toHaveBeenCalled();
      expect(sockets[0]!.send).toHaveBeenCalledWith(
        expect.stringContaining('workspace_not_enabled')
      );
    } finally {
      delete gate.MEET_AI_DISABLED_WORKSPACE_IDS;
    }
  });

  it('ends a disconnected revoked session instead of arming recovery', async () => {
    const h = harness();
    const object = await h.construct();
    const deadline = h.saved().disconnectedRecoveryDeadline;
    const gate = env as unknown as Record<string, string | undefined>;
    gate.MEET_AI_DISABLED_WORKSPACE_IDS = h.saved().identity.workspaceId!;
    try {
      h.storage.setAlarm.mockClear();
      now += 1000;
      await object.alarm();
      await h.drain();
      expect(h.saved().ended).toBe(true);
      expect(mocks.connect).not.toHaveBeenCalled();
      expect(mocks.finalize).toHaveBeenCalled();
      expect(h.storage.setAlarm).not.toHaveBeenCalledWith(deadline);
      expect(mocks.room).not.toHaveBeenCalled();
    } finally {
      delete gate.MEET_AI_DISABLED_WORKSPACE_IDS;
    }
  });

  it('still signals the end of input on an ordinary stop', async () => {
    const h = harness();
    const object = await h.construct();
    mocks.room.mockResolvedValue({ choice: continueChoice(h.saved()) });
    expect((await reconnect(object, h.saved())).status).toBe(101);
    await h.drain();
    const provider = await mocks.connect.mock.results[0]!.value;
    sockets[0]!.dispatchEvent(
      Object.assign(new Event('message'), {
        data: JSON.stringify({ type: 'stop' }),
      })
    );
    await vi.waitFor(() => expect(h.saved().ended).toBe(true));
    expect(mocks.drain).toHaveBeenCalledWith(provider, true);
  });

  it('ends on the next tick when the reviewed opt-in is withdrawn mid-session', async () => {
    const h = harness();
    const object = await h.construct();
    mocks.room.mockResolvedValue({ choice: continueChoice(h.saved()) });
    expect((await reconnect(object, h.saved())).status).toBe(101);
    await h.drain();
    const gate = env as unknown as Record<string, string | undefined>;
    try {
      now += 20_000;
      await object.alarm();
      await h.drain();
      expect(h.saved().ended).toBe(true);
      expect(mocks.finalize).toHaveBeenCalled();
      expect(mocks.connect).toHaveBeenCalledTimes(1);
    } finally {
    }
  });

  async function revokedAttached(
    key = 'MEET_AI_DISABLED_WORKSPACE_IDS',
    value?: string
  ) {
    const saved = {
      ...fixture(),
      billing: {
        id: 'synthetic-billing',
        sequence: 1,
        usage: {},
        costUsd: 0.01,
        previousCostUsd: 0,
        openedAt: now,
        incomplete: false,
      },
      pendingUsage: true,
    } as unknown as SavedSession;
    const h = harness(saved);
    const object = await h.construct();
    mocks.room.mockResolvedValue({ choice: continueChoice(h.saved()) });
    expect((await reconnect(object, h.saved())).status).toBe(101);
    await h.drain();
    const provider = await mocks.connect.mock.results[0]!.value;
    expect(provider).toBeDefined();
    const gate = env as unknown as Record<string, string | undefined>;
    gate[key] = value ?? h.saved().identity.workspaceId!;
    return { h, provider, gate, object };
  }
  function expectRevokedSettlement(
    h: ReturnType<typeof harness>,
    provider: { sendRealtimeInput: ReturnType<typeof vi.fn> }
  ) {
    expect(h.saved().ended).toBe(true);
    // Attached provider receives no audio and no end-of-stream signal.
    expect(provider.sendRealtimeInput).not.toHaveBeenCalled();
    expect(mocks.drain).toHaveBeenCalledWith(provider, false);
    // Usage already received still settles; pending usage is incomplete.
    expect(mocks.finalize).toHaveBeenCalled();
    expect(h.saved().billing?.incomplete).toBe(true);
    expect(h.saved().coverageGap).toBe(true);
    expect(h.storage.setAlarm).not.toHaveBeenCalledWith(
      h.saved().disconnectedRecoveryDeadline
    );
  }

  it('closes an attached session on the periodic tick when the operator kill binding arrives', async () => {
    const { h, provider, gate, object } = await revokedAttached(
      'MEET_AI_KILL_SWITCH',
      'true'
    );
    try {
      now += 20_000;
      await object.alarm();
      await h.drain();
      expectRevokedSettlement(h, provider);
    } finally {
      delete gate.MEET_AI_KILL_SWITCH;
    }
  });

  it('applies a gate denial before a client stop', async () => {
    const { h, provider, gate } = await revokedAttached();
    try {
      sockets[0]!.dispatchEvent(
        Object.assign(new Event('message'), {
          data: JSON.stringify({ type: 'stop' }),
        })
      );
      await vi.waitFor(() => expect(h.saved().ended).toBe(true));
      await h.drain();
      expectRevokedSettlement(h, provider);
    } finally {
      delete gate.MEET_AI_DISABLED_WORKSPACE_IDS;
    }
  });

  it('applies a gate denial before abnormal-close recovery', async () => {
    const { h, provider, gate } = await revokedAttached();
    try {
      sockets[0]!.disconnect(1006);
      await h.drain();
      await vi.waitFor(() => expect(h.saved().ended).toBe(true));
      await h.drain();
      expectRevokedSettlement(h, provider);
      expect(h.saved().disconnectedRecoveryDeadline).toBeUndefined();
    } finally {
      delete gate.MEET_AI_DISABLED_WORKSPACE_IDS;
    }
  });

  it('still pauses and signals the end of input on an eligible abnormal close', async () => {
    const h = harness();
    const object = await h.construct();
    mocks.room.mockResolvedValue({ choice: continueChoice(h.saved()) });
    expect((await reconnect(object, h.saved())).status).toBe(101);
    await h.drain();
    const provider = await mocks.connect.mock.results[0]!.value;
    sockets[0]!.disconnect(1006);
    await h.drain();
    expect(provider.sendRealtimeInput).toHaveBeenCalledWith({
      audioStreamEnd: true,
    });
    expect(h.saved().ended).not.toBe(true);
    expect(h.saved().disconnectedRecoveryDeadline).toBe(now + 30_000);
  });

  const control = (object: MeetLiveDurableObject, saved: SavedSession) =>
    object.fetch(
      new Request('https://live.internal/control', {
        method: 'POST',
        body: JSON.stringify({
          action: 'stop',
          ownerId: saved.claims.ownerId,
          meetingId: saved.claims.meetingId,
        }),
      })
    );

  it('ends a revoked session from the internal control stop without further input', async () => {
    const { h, provider, gate, object } = await revokedAttached();
    try {
      const response = await control(object, h.saved());
      expect(response.status).toBe(200);
      await h.drain();
      expectRevokedSettlement(h, provider);
    } finally {
      delete gate.MEET_AI_DISABLED_WORKSPACE_IDS;
    }
  });

  it('still signals the end of input on an eligible internal control stop', async () => {
    const h = harness();
    const object = await h.construct();
    mocks.room.mockResolvedValue({ choice: continueChoice(h.saved()) });
    expect((await reconnect(object, h.saved())).status).toBe(101);
    await h.drain();
    const provider = await mocks.connect.mock.results[0]!.value;
    expect((await control(object, h.saved())).status).toBe(200);
    expect(mocks.drain).toHaveBeenCalledWith(provider, true);
  });
});
