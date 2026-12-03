import { beforeEach, expect, it } from 'vitest';
import { admitOrHold, createMeetRoomSnapshot } from './index';
import {
  applyMiraRoomConsent,
  fenceMiraRoomRequest,
} from './room-mira-consent';
import {
  acceptMira,
  miraChoice,
  miraToken as token,
  withConfirm,
} from './room-mira.fixtures';
import {
  type RoomChatMessage,
  type RoomServiceResult,
  roomService,
  type RoomServiceState,
} from './room-service';

const host = '00000000-0000-4000-8000-0000000000a1';
const bob = '00000000-0000-4000-8000-0000000000b2';
const carol = '00000000-0000-4000-8000-0000000000c3';

let room: RoomServiceState;
function act(id: string, input: unknown, role: 'host' | 'speaker' = 'speaker') {
  const t = token(id, role);
  const run = (current: RoomServiceState, command: unknown) =>
    applyMiraRoomConsent(current, t, command) ??
    fenceMiraRoomRequest(current, t, command, () =>
      roomService(current, t, command)
    );
  const result = withConfirm(run(room, input), run) as RoomServiceResult;
  room = result.state;
  return result;
}
const line = (id: string, accountId: string, body: string) =>
  ({
    type: 'chat.message',
    id,
    body,
    userId: accountId,
    accountId,
    displayName: accountId,
    createdAt: new Date().toISOString(),
  }) as RoomChatMessage;
const proactive = (id: string, messageId: string) =>
  act(id, { action: 'ai.reserve', messageId, proactive: true });

beforeEach(() => {
  room = createMeetRoomSnapshot();
  for (const id of [host, bob, carol])
    room = admitOrHold(
      room,
      token(id, 'speaker'),
      '2026-11-24T00:00:00Z'
    ).state;
  room = acceptMira(room, host);
  act(bob, miraChoice(room, 'on'));
  room = {
    ...room,
    chat: [
      line('q-bob', bob, 'Is osmosis the same as diffusion?'),
      line('q-carol', carol, 'What is the difference between them?'),
      line('note-bob', bob, 'I will send the slides after class'),
    ],
  };
});

it('reserves the asker’s own question and posts a linked, labelled answer', () => {
  const reserved = proactive(bob, 'q-bob');
  expect(reserved.status ?? 200).toBe(200);
  expect(reserved.body).toMatchObject({
    prompt: 'Is osmosis the same as diffusion?',
    proactive: { confidence: 'balanced', length: 'standard', language: 'auto' },
  });
  expect(room.aiRequests?.['q-bob']).toMatchObject({
    proactive: true,
    status: 'pending',
  });
  expect(room.miraProactive?.reserved).toHaveLength(1);
  const finished = act(bob, {
    action: 'ai.finish',
    messageId: 'q-bob',
    body: 'Not quite: osmosis is water crossing a membrane.',
    costUsd: 0,
  });
  expect(finished.messages?.[0]).toMatchObject({
    assistant: true,
    proactive: true,
    replyToMessageId: 'q-bob',
  });
});

it('a skipped answer posts nothing', () => {
  proactive(bob, 'q-bob');
  const finished = act(bob, {
    action: 'ai.finish',
    messageId: 'q-bob',
    costUsd: 0,
  });
  expect(finished.messages).toEqual([]);
  expect(room.chat?.some((message) => message.assistant)).toBe(false);
});

it('refuses other people’s questions, statements, off choices and off rooms', () => {
  expect(proactive(bob, 'q-carol').status).toBe(404);
  expect(proactive(bob, 'note-bob').status).toBe(404);
  // Carol never turned room Mira on, so her own question is fenced.
  expect(proactive(carol, 'q-carol')).toMatchObject({
    status: 409,
    body: { code: 'MIRA_ROOM_CONSENT_REQUIRED' },
  });
  room = {
    ...room,
    settings: { ...room.settings, shareNotes: false, miraProactive: false },
  };
  expect(proactive(bob, 'q-bob').status).toBe(409);
  expect(room.aiRequests?.['q-bob']).toBeUndefined();
});

it('a question can be reserved once', () => {
  proactive(bob, 'q-bob');
  act(bob, { action: 'ai.finish', messageId: 'q-bob', costUsd: 0 });
  expect(proactive(bob, 'q-bob').status).toBe(409);
});
