// Invented people and signed calls for the sleep probe Worker.
import { randomBytes } from 'node:crypto';
import {
  chatRealtimeBodyDigest,
  signChatRealtimeTicket,
} from '../../../../packages/realtime/src/chat/ticket.ts';
import { messageEvent, openSocket } from '../runtime-client.mjs';

export const FRONT = { state: 'foreground', t: 'presence' };
const seconds = () => Math.floor(Date.now() / 1000);

/** One workspace and one conversation of their own for every run. */
export function createProbe(origin, secret) {
  const run = randomBytes(3).toString('hex');
  const id = (kind, index) =>
    `00000000-0000-4000-8000-${run}${kind}${index.toString(16).padStart(5, '0')}`;
  const wsId = id('a', 0);
  const conversationId = id('c', 0);
  const names = { conversation: `${wsId}:${conversationId}`, inbox: wsId };
  const person = (index) => id('0', index);

  const signed = async (content) =>
    signChatRealtimeTicket(
      {
        aud: 'chat-realtime',
        bodySha256: await chatRealtimeBodyDigest(content),
        exp: seconds() + 60,
        iat: seconds(),
        kind: 'publish',
        v: 1,
        wsId,
      },
      secret
    );

  async function control(action, room) {
    const url = new URL(
      `/probe/${action}?room=${encodeURIComponent(names[room])}`,
      origin
    );
    const response = await fetch(url, {
      headers: {
        authorization: `Bearer ${await signed(url.pathname + url.search)}`,
      },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`${action}: HTTP ${response.status}`);
    return response.json();
  }

  return {
    names,
    person,
    async connect(room, index, { lifetime, userId = person(index) } = {}) {
      const iat = seconds();
      const ticket = await signChatRealtimeTicket(
        {
          aud: 'chat-realtime',
          ...(room === 'conversation' ? { conversationId } : {}),
          exp: iat + (lifetime ?? (room === 'inbox' ? 300 : 900)),
          iat,
          kind: 'subscribe',
          room,
          userId,
          v: 1,
          wsId,
        },
        secret
      );
      return openSocket(origin, ticket);
    },
    /** When the room was started and woken, by its own clock. */
    log: (room) => control('log', room),
    erase: (room) => control('erase', room),
    /** Whom the Web app would not send a push: they have Chat in front. */
    async inFront() {
      const body = JSON.stringify(
        messageEvent('message.created', {
          actorUserId: person(0),
          audience: { scope: 'users', userIds: [person(0), person(1)] },
          conversationId,
          wsId,
        })
      );
      const response = await fetch(new URL('/v1/publish', origin), {
        body,
        headers: {
          authorization: `Bearer ${await signed(body)}`,
          'content-type': 'application/json',
        },
        method: 'POST',
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`publish: HTTP ${response.status}`);
      return (await response.json()).foregroundUserIds;
    },
  };
}
