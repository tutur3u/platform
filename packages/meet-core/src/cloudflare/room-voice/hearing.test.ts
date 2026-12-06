import { expect, it } from 'vitest';
import {
  deliverRoomVoicePlayback,
  ROOM_VOICE_MEDIA_MS,
  RoomVoiceHearing,
} from './hearing';

const IDLE = 45_000;
const T = 1_700_000_000_000;

it('ends a room nobody spoke in as idle', () => {
  const hearing = new RoomVoiceHearing();
  expect(hearing.quietReason(T + IDLE, IDLE)).toBe('idle');
});

it('ends as idle when a connected microphone only sent silence', () => {
  const hearing = new RoomVoiceHearing();
  hearing.granted(true, T);
  for (let at = T; at <= T + IDLE; at += 1_000) hearing.frame(false, true, at);
  expect(hearing.quietReason(T + IDLE, IDLE)).toBe('idle');
});

it('ends as connect when speech arrived that Mira could not use', () => {
  const hearing = new RoomVoiceHearing();
  hearing.granted(true, T);
  hearing.frame(true, false, T + IDLE - 1);
  expect(hearing.quietReason(T + IDLE, IDLE)).toBe('connect');
  // Speech older than the idle window no longer names the session.
  hearing.frame(false, true, T + 2 * IDLE - 1);
  expect(hearing.quietReason(T + 2 * IDLE, IDLE)).toBe('idle');
});

it('ends as connect when a granted microphone delivered nothing', () => {
  const hearing = new RoomVoiceHearing();
  hearing.granted(true, T);
  expect(hearing.quietReason(T + ROOM_VOICE_MEDIA_MS - 1, IDLE)).toBe('idle');
  expect(hearing.quietReason(T + ROOM_VOICE_MEDIA_MS, IDLE)).toBe('connect');
});

it('measures a fresh grant from when it was given', () => {
  const hearing = new RoomVoiceHearing();
  hearing.granted(true, T);
  hearing.granted(false, T + 10_000);
  hearing.granted(true, T + 40_000);
  hearing.granted(true, T + 44_000);
  expect(hearing.quietReason(T + IDLE, IDLE)).toBe('idle');
  expect(hearing.quietReason(T + 40_000 + ROOM_VOICE_MEDIA_MS, IDLE)).toBe(
    'connect'
  );
});

it('ends as connect when frames stopped for the media window', () => {
  const hearing = new RoomVoiceHearing();
  hearing.granted(true, T);
  hearing.frame(false, true, T + 10_000);
  expect(hearing.quietReason(T + 10_000 + ROOM_VOICE_MEDIA_MS - 1, IDLE)).toBe(
    'idle'
  );
  expect(hearing.quietReason(T + 10_000 + ROOM_VOICE_MEDIA_MS, IDLE)).toBe(
    'connect'
  );
});

it('counts frames, speech, unused speech and missed playback only', () => {
  const hearing = new RoomVoiceHearing();
  hearing.frame(true, true, T);
  hearing.frame(true, false, T + 20);
  hearing.frame(false, false, T + 40);
  hearing.playbackMissed();
  expect(hearing.summary()).toEqual({
    frames: 3,
    speech: 2,
    unused: 1,
    playbackMissed: 1,
  });
});

it('sends a reply to an open playback socket without counting a miss', () => {
  const hearing = new RoomVoiceHearing();
  const sent: Uint8Array[] = [];
  const socket = {
    readyState: WebSocket.OPEN,
    send: (packet: Uint8Array) => sent.push(packet),
  } as Pick<WebSocket, 'readyState' | 'send'>;
  const packet = new Uint8Array([1, 2, 3]);
  expect(deliverRoomVoicePlayback(socket, packet, hearing)).toBe(true);
  expect(sent).toEqual([packet]);
  expect(hearing.summary().playbackMissed).toBe(0);
});

it.each([
  ['no playback socket', undefined],
  ['a closing playback socket', WebSocket.CLOSING],
  ['a closed playback socket', WebSocket.CLOSED],
])('counts a reply Mira could not play with %s', (_name, readyState) => {
  const hearing = new RoomVoiceHearing();
  const send = (_packet: Uint8Array) => {
    throw new Error('A reply was sent to a socket that was not open');
  };
  const socket =
    readyState === undefined
      ? undefined
      : ({ readyState, send } as Pick<WebSocket, 'readyState' | 'send'>);
  expect(deliverRoomVoicePlayback(socket, new Uint8Array(1), hearing)).toBe(
    false
  );
  expect(hearing.summary().playbackMissed).toBe(1);
});
