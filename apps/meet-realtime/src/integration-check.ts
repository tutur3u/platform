/**
 * End-to-end check of the meet realtime stack against the real Cloudflare
 * Realtime SFU.
 *
 *   set -a && . apps/meet-realtime/.dev.vars && set +a \
 *     && bun apps/meet-realtime/src/integration-check.ts
 *
 * Boots the room server on a scratch port, connects a host and a guest over
 * WebSockets with signed tokens, and asserts the room behaviours the UI depends
 * on. Nothing derived from the app secret is printed.
 */
import {
  getMeetRealtimeScopesForRole,
  type MeetRealtimeRole,
  type MeetRealtimeServerMessage,
  meetRealtimeTokenPayloadSchema,
} from '../../../packages/realtime/src/meet';
import { signMeetRealtimeToken } from '../../../packages/realtime/src/meet/token';
import { validateMeetCheckEndpoint } from './check-endpoint';
import { checkNoteSharing, notesCanaryWorkspace } from './check-note-sharing';
import { createMeetRealtimeServer } from './server';

const PORT = 7899;
// Default checks prove containment. To exercise enable paths, explicitly set
// MEET_CHECK_NOTES_CANARY_WS_ID to a dedicated synthetic UUID with no database
// row. The room-state probe signs a short-lived scope for that UUID.
const NOTES_CANARY = notesCanaryWorkspace(
  process.env.MEET_CHECK_NOTES_CANARY_WS_ID
);
const WS_ID = NOTES_CANARY ?? '0f1a64f7-780f-4d30-9d72-5530f204e95c';
const MEETING_ID = crypto.randomUUID();
const HOST_ID = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const GUEST_ID = '4b320da6-6c8a-43fe-b1bf-09fbe77303f9';
const SECRET = process.env.MEET_REALTIME_TOKEN_SECRET || 'integration-secret';
const REMOTE_URL = process.env.MEET_CHECK_REALTIME_URL;
const ROOM_URL = validateMeetCheckEndpoint(
  REMOTE_URL || `ws://127.0.0.1:${PORT}/realtime`
);
if (REMOTE_URL && !process.env.MEET_REALTIME_TOKEN_SECRET?.trim()) {
  throw new Error('Remote checks require MEET_REALTIME_TOKEN_SECRET');
}

let failures = 0;

function check(label: string, ok: boolean, detail = '') {
  process.stdout.write(
    `${ok ? 'PASS' : 'FAIL'}: ${label}${detail ? ` — ${detail}` : ''}\n`
  );
  if (!ok) failures += 1;
}

function mintToken(
  role: MeetRealtimeRole,
  userId: string,
  admission: 'open' | 'lobby',
  displayName: string,
  notesCanaryWrite = false
) {
  return signMeetRealtimeToken(
    meetRealtimeTokenPayloadSchema.parse({
      admission,
      displayName,
      exp: Math.floor(Date.now() / 1000) + (notesCanaryWrite ? 30 : 600),
      limits: {},
      meetingId: MEETING_ID,
      mode: 'call',
      role,
      roomId: `${WS_ID}:${MEETING_ID}`,
      scopes: [
        ...getMeetRealtimeScopesForRole(role),
        ...(notesCanaryWrite ? ['meet:notes-sharing'] : []),
      ],
      userId,
      wsId: WS_ID,
    }),
    SECRET
  );
}

class TestClient {
  readonly received: MeetRealtimeServerMessage[] = [];
  private socket?: WebSocket;

  async connect(token: string) {
    this.socket = new WebSocket(
      `${ROOM_URL}?token=${encodeURIComponent(token)}`
    );
    this.socket?.addEventListener('message', (event) => {
      this.received.push(JSON.parse(String(event.data)));
    });
    await new Promise<void>((resolve, reject) => {
      this.socket?.addEventListener('open', () => resolve());
      this.socket?.addEventListener('error', () =>
        reject(new Error('ws_error'))
      );
    });
  }

  send(message: unknown) {
    this.socket?.send(JSON.stringify(message));
  }

  close() {
    this.socket?.close();
  }

  /** Waits for the first message of `type`, or resolves null on timeout. */
  waitFor<T extends MeetRealtimeServerMessage['type']>(
    type: T,
    predicate: (message: MeetRealtimeServerMessage) => boolean = () => true,
    timeoutMs = 8000
  ): Promise<Extract<MeetRealtimeServerMessage, { type: T }> | null> {
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve) => {
      const poll = () => {
        const found = this.received.find(
          (message) => message.type === type && predicate(message)
        );
        if (found) {
          resolve(found as Extract<MeetRealtimeServerMessage, { type: T }>);
          return;
        }
        if (Date.now() > deadline) {
          resolve(null);
          return;
        }
        setTimeout(poll, 25);
      };
      poll();
    });
  }
}

const server = REMOTE_URL ? null : createMeetRealtimeServer({ port: PORT });
process.stdout.write(`room server ${ROOM_URL}\n\n`);

const host = new TestClient();
const guest = new TestClient();

try {
  await host.connect(mintToken('host', HOST_ID, 'open', 'Host'));
  const hostReady = await host.waitFor('ready');
  check('host joins and is admitted', hostReady?.admission === 'admitted');
  check('host is issued the host role', hostReady?.role === 'host');

  // --- lobby -------------------------------------------------------------
  await guest.connect(mintToken('speaker', GUEST_ID, 'lobby', 'Guest'));
  const guestReady = await guest.waitFor('ready');
  check(
    'lobby guest is held in the waiting room',
    guestReady?.admission === 'waiting'
  );

  const pending = await host.waitFor(
    'admission.pending',
    (m) => m.type === 'admission.pending' && m.participants.length > 0
  );
  check(
    'host is notified of the waiting outside account',
    pending?.participants[0]?.displayName === 'Guest' &&
      pending.participants[0]?.external === true
  );

  guest.send({ body: 'let me in', type: 'chat.message' });
  const blocked = await guest.waitFor('error', undefined, 2000);
  check('waiting guest cannot chat', blocked?.error === 'awaiting_admission');

  host.send({ admit: true, type: 'admission.decide', userId: GUEST_ID });
  const admitted = await guest.waitFor('admission.result');
  check('host admits the guest', admitted?.admitted === true);

  const presence = await host.waitFor(
    'presence',
    (m) => m.type === 'presence' && m.presence.length === 2
  );
  check(
    'both participants appear in presence',
    presence?.presence.length === 2
  );

  // --- chat and hand raise ----------------------------------------------
  guest.send({ body: 'hello room', type: 'chat.message' });
  const chat = await host.waitFor('chat.message');
  check('chat reaches the other participant', chat?.body === 'hello room');
  check('chat carries the sender display name', chat?.displayName === 'Guest');

  guest.send({ raised: true, type: 'hand.raise' });
  const stage = await host.waitFor(
    'stage',
    (m) => m.type === 'stage' && m.stage.raisedHandUserIds.includes(GUEST_ID)
  );
  check('guest can raise their own hand', Boolean(stage));

  if (REMOTE_URL) {
    // Background browser tabs can delay timers beyond the heartbeat TTL.
    await Bun.sleep(40_000);
    // Idle rooms do not broadcast periodically. Probe the still-open room with
    // real delivery instead of requiring a heartbeat-triggered presence event.
    const probeBody = `Idle survival probe ${MEETING_ID}`;
    host.send({ type: 'chat.message', body: probeBody });
    const probe = await guest.waitFor(
      'chat.message',
      (message) => message.type === 'chat.message' && message.body === probeBody
    );
    const observer = new TestClient();
    try {
      // A new observer requests fresh room state without refreshing either
      // original participant, so silently pruned presence cannot be hidden.
      const observerId = crypto.randomUUID();
      await observer.connect(
        mintToken('speaker', observerId, 'open', 'Observer')
      );
      const latest = await observer.waitFor('presence');
      check(
        'connected participants survive delayed browser heartbeats',
        Boolean(probe) &&
          latest?.presence.some((entry) => entry.userId === HOST_ID) === true &&
          latest.presence.some((entry) => entry.userId === GUEST_ID)
      );
    } finally {
      observer.close();
    }
  }

  // --- Cloudflare SFU ----------------------------------------------------
  host.send({ requestId: 'sfu-1', type: 'sfu.session.create' });
  const sfu = await host.waitFor(
    'sfu.response',
    (m) => m.type === 'sfu.response' && m.requestId === 'sfu-1',
    12_000
  );
  const sessionId = (sfu?.result as { sessionId?: string } | undefined)
    ?.sessionId;
  check(
    'room server creates a real Cloudflare SFU session',
    Boolean(sessionId),
    sessionId
      ? `session ${sessionId.slice(0, 8)}…`
      : host.received
          .filter(
            (message) =>
              message.type === 'error' && message.requestId === 'sfu-1'
          )
          .map((message) =>
            message.type === 'error'
              ? message.error.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
              : ''
          )
          .join('; ') || 'no sessionId returned'
  );

  if (REMOTE_URL) {
    const iceServers = (
      sfu?.result as
        | {
            iceServers?: Array<{
              urls: string[];
              username?: string;
              credential?: string;
            }>;
          }
        | undefined
    )?.iceServers;
    check(
      'admitted session receives expiring TURN credentials including TLS443',
      Boolean(
        iceServers?.some(
          (server) =>
            server.username &&
            server.credential &&
            server.urls.includes('turns:turn.cloudflare.com:443?transport=tcp')
        )
      )
    );
  }

  // --- host controls -----------------------------------------------------
  host.send({ kinds: ['audio'], type: 'participant.mute', userId: GUEST_ID });
  const muted = await host.waitFor('participant.muted');
  check('host can force-mute a participant', muted?.userId === GUEST_ID);

  guest.send({ kinds: ['audio'], type: 'participant.mute', userId: HOST_ID });
  const refused = await guest.waitFor(
    'error',
    (m) => m.type === 'error' && m.error === 'permission_denied',
    2000
  );
  check('a speaker cannot mute the host', Boolean(refused));

  host.send({ type: 'participant.remove', userId: GUEST_ID });
  const removed = await host.waitFor('participant.removed');
  check('host can remove a participant', removed?.userId === GUEST_ID);
  if (REMOTE_URL) {
    const endpoint = new URL(ROOM_URL);
    endpoint.protocol = 'https:';
    endpoint.pathname = '/room-state';
    const policy = (role: MeetRealtimeRole, settings?: object) =>
      fetch(endpoint, {
        method: settings ? 'PATCH' : 'GET',
        headers: {
          Authorization: `Bearer ${mintToken(role, role === 'host' ? HOST_ID : GUEST_ID, 'lobby', 'Policy check', Boolean(NOTES_CANARY && settings && role === 'host'))}`,
          'Content-Type': 'application/json',
        },
        body: settings ? JSON.stringify(settings) : undefined,
        signal: AbortSignal.timeout(5000),
      });
    check(
      'guest cannot change notes sharing',
      (await policy('speaker', { shareNotes: true })).status === 403
    );
    check(
      'live sharing enable follows containment policy and disabling succeeds',
      await checkNoteSharing(
        (settings) => policy('host', settings),
        'shareNotes',
        Boolean(NOTES_CANARY)
      )
    );
    if (NOTES_CANARY) await policy('host', { shareNotes: true });
    const returning = new TestClient();
    try {
      await returning.connect(mintToken('speaker', GUEST_ID, 'lobby', 'Guest'));
      await returning.waitFor('ready');
      host.send({ admit: true, type: 'admission.decide', userId: GUEST_ID });
      await returning.waitFor('admission.result');
      check(
        'guest live notes access follows containment policy',
        (await (await policy('speaker')).json()).canReadNotes ===
          Boolean(NOTES_CANARY)
      );
      host.send({ type: 'room.end', requestId: 'end-policy-check' });
      const endedAck = await host.waitFor(
        'room.ended',
        (message) =>
          message.type === 'room.ended' &&
          message.requestId === 'end-policy-check'
      );
      check(
        'host receives a correlated room-end acknowledgement',
        Boolean(endedAck)
      );
      const endedPolicy = await (await policy('speaker')).json();
      check(
        'ending the room disables post-call sharing by default',
        endedPolicy.ended === true && endedPolicy.canReadNotes === false
      );
      check(
        'post-call enable follows containment policy and disabling succeeds',
        await checkNoteSharing(
          (settings) => policy('host', settings),
          'shareNotesAfterMeeting',
          Boolean(NOTES_CANARY)
        )
      );
      if (NOTES_CANARY) {
        await policy('host', { shareNotesAfterMeeting: true });
        check(
          'approved guest can read opted-in post-call notes',
          (await (await policy('speaker')).json()).canReadNotes === true
        );
      }
      await policy('host', { shareNotesAfterMeeting: false });
      check(
        'post-call sharing revocation takes effect',
        (await (await policy('speaker')).json()).canReadNotes === false
      );
    } finally {
      returning.close();
    }
  }
} catch (error) {
  check('integration run completed', false, String(error));
} finally {
  host.close();
  guest.close();
  server?.stop(true);
}

process.stdout.write(
  `\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}\n`
);
process.exit(failures === 0 ? 0 : 1);
