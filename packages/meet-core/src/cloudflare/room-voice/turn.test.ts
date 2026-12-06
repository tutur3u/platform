import { afterEach, expect, it, vi } from 'vitest';
import {
  containsMiraWake,
  ROOM_VOICE_SILENCE_MS,
  ROOM_VOICE_SUSTAINED_FRAMES,
  RoomVoiceTurn,
} from './turn';

const speech = Uint8Array.of(0, 16);

function controller(
  current = () => true,
  output = vi.fn(() => true),
  mode: 'addressed' | 'proactive' = 'addressed'
) {
  const caption = vi.fn();
  const sendRealtimeInput = vi.fn();
  const turn = new RoomVoiceTurn(
    { sendRealtimeInput, close: vi.fn() },
    current,
    () => mode,
    output,
    caption,
    vi.fn()
  );
  const respond = (text: string, audio = 'AhA=') =>
    turn.message({
      serverContent: {
        inputTranscription: { text },
        outputTranscription: { text: 'Hello' },
        modelTurn: {
          parts: [
            { inlineData: { data: audio, mimeType: 'audio/pcm;rate=24000' } },
          ],
        },
        turnComplete: true,
      },
    });
  return { turn, respond, output, caption, sendRealtimeInput };
}

afterEach(() => vi.useRealTimers());

it('recognizes Mira as a name on word boundaries including spaced Vietnamese forms', () => {
  expect(containsMiraWake('Mira, cho mình hỏi')).toBe(true);
  expect(containsMiraWake('Mi ra ơi giúp mình với')).toBe(true);
  expect(containsMiraWake('Mi-ra can you hear me?')).toBe(true);
  expect(containsMiraWake('A miracle')).toBe(false);
});

it('holds the floor until silence and refuses unaddressed model audio', () => {
  vi.useFakeTimers();
  const { turn, respond, output, caption, sendRealtimeInput } = controller();
  turn.push('first', speech, 1);
  turn.push('second', speech, 2);
  expect(sendRealtimeInput).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  expect(sendRealtimeInput).toHaveBeenLastCalledWith({ activityEnd: {} });
  respond('Just talking');
  expect(output).not.toHaveBeenCalled();
  expect(caption).not.toHaveBeenCalledWith(
    expect.any(String),
    expect.anything(),
    expect.anything()
  );
  expect(caption).not.toHaveBeenCalledWith(
    expect.anything(),
    true,
    expect.anything()
  );
  expect(caption).toHaveBeenLastCalledWith(undefined, false, {
    phase: 'listening',
    inputLevel: 0,
  });

  turn.push('second', speech, 701);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('Mira, can you help?');
  expect(output).toHaveBeenCalledOnce();
  expect(caption).toHaveBeenCalledWith('Hello', true, {
    phase: 'speaking',
    inputLevel: 0,
  });
  vi.advanceTimersByTime(20);
  expect(caption).toHaveBeenLastCalledWith(undefined, false, {
    phase: 'listening',
    inputLevel: 0,
  });
  turn.close();
});

it('discards a pending answer on mute and accepts a fresh turn after unmute', () => {
  vi.useFakeTimers();
  const { turn, respond, output, sendRealtimeInput } = controller();
  turn.push('speaker', speech, 1);
  turn.pause();
  expect(sendRealtimeInput).toHaveBeenLastCalledWith({ activityEnd: {} });
  respond('Mira, old question');
  expect(output).not.toHaveBeenCalled();

  turn.push('speaker', speech, 701);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('Mira, new question');
  expect(output).toHaveBeenCalledOnce();
  turn.close();
});

it('ignores brief noise spikes during response generation while still allowing sustained barge-in', () => {
  vi.useFakeTimers();
  const { turn, respond, output, caption } = controller();
  turn.push('speaker', speech, 1);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  // Single transient click while Gemini is thinking must not silently discard the reply.
  turn.push('speaker', speech, 750);
  respond('Mira, what is two plus two?');
  expect(output).toHaveBeenCalledOnce();
  expect(caption).toHaveBeenCalledWith(
    'Hello',
    true,
    expect.objectContaining({ phase: 'speaking' })
  );

  // Advance past playback, start a new turn, and confirm sustained speech DOES cancel.
  vi.advanceTimersByTime(40);
  turn.push('speaker', speech, 900);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  for (let i = 0; i < ROOM_VOICE_SUSTAINED_FRAMES; i++)
    turn.push('speaker', speech, 1620 + i * 20);
  respond('Mira, interrupted answer');
  expect(output).toHaveBeenCalledOnce();
  turn.close();
});

it('emits hearing-you, thinking, speaking, and listening phase telemetry', () => {
  vi.useFakeTimers();
  const { turn, respond, caption } = controller();
  turn.push('speaker', speech, 1);
  expect(caption).toHaveBeenCalledWith(
    undefined,
    false,
    expect.objectContaining({
      phase: 'hearing-you',
      source: 'speaker',
      inputLevel: expect.any(Number),
    })
  );
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  expect(caption).toHaveBeenCalledWith(
    undefined,
    false,
    expect.objectContaining({ phase: 'thinking', inputLevel: 0 })
  );
  respond('Mira, say hi');
  expect(caption).toHaveBeenCalledWith(
    'Hello',
    true,
    expect.objectContaining({ phase: 'speaking' })
  );
  vi.advanceTimersByTime(20);
  expect(caption).toHaveBeenLastCalledWith(
    undefined,
    false,
    expect.objectContaining({ phase: 'listening', inputLevel: 0 })
  );
  turn.close();
});

it.each(['Mira ơi', 'Mira', 'Mi ra', 'Mi-ra', 'Mira hey'])(
  'answers the same microphone after a standalone %s wake and a pause',
  (wake) => {
    vi.useFakeTimers();
    const { turn, respond, output } = controller();
    turn.push('speaker', speech, 1);
    vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
    respond(wake, '');
    turn.push('speaker', speech, 800);
    vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
    respond('Hai cộng hai bằng mấy?');
    expect(output).toHaveBeenCalledOnce();
    turn.close();
  }
);

it.each(['another microphone', 'expired', 'revoked'] as const)(
  'does not use a standalone wake for a later turn when it is %s',
  (condition) => {
    vi.useFakeTimers();
    const { turn, respond, output } = controller();
    turn.push('speaker', speech, 1);
    vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
    respond('Mira ơi', '');
    if (condition === 'expired') vi.advanceTimersByTime(11_000);
    if (condition === 'revoked') turn.dropSource('speaker');
    turn.push(
      condition === 'another microphone' ? 'other' : 'speaker',
      speech,
      800
    );
    vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
    respond('Hai cộng hai bằng mấy?');
    expect(output).not.toHaveBeenCalled();
    turn.close();
  }
);

it('does not announce speaking when the SFU publisher rejects the audio', () => {
  vi.useFakeTimers();
  const output = vi.fn(() => false);
  const { turn, respond, caption } = controller(() => true, output);
  turn.push('speaker', speech, 1);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('Mira, say hi');
  expect(output).toHaveBeenCalledOnce();
  expect(caption).not.toHaveBeenCalledWith(
    expect.anything(),
    true,
    expect.anything()
  );
  expect(caption).toHaveBeenLastCalledWith(undefined, false, {
    phase: 'listening',
    inputLevel: 0,
  });
  turn.close();
});

it('caps extra-long model audio gracefully without terminating the room voice session', () => {
  vi.useFakeTimers();
  const output = vi.fn(() => true);
  const caption = vi.fn();
  const stop = vi.fn();
  const turn = new RoomVoiceTurn(
    { sendRealtimeInput: vi.fn(), close: vi.fn() },
    () => true,
    () => 'proactive',
    output,
    caption,
    stop
  );
  turn.push('speaker', speech, 1);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  const chunk = btoa(String.fromCharCode(...new Uint8Array(48_000).fill(4)));
  for (let i = 0; i < 30; i++) {
    turn.message({
      serverContent: {
        modelTurn: {
          parts: [
            { inlineData: { data: chunk, mimeType: 'audio/pcm;rate=24000' } },
          ],
        },
      },
    });
  }
  turn.message({
    serverContent: {
      outputTranscription: { text: 'Long answer' },
      turnComplete: true,
    },
  });
  expect(stop).not.toHaveBeenCalled();
  expect(output).toHaveBeenCalled();
  turn.close();
});

it('discards only the dropped speaker’s turn and lets another speaker continue', () => {
  vi.useFakeTimers();
  const { turn, respond, output, sendRealtimeInput } = controller();
  turn.push('first', speech, 1);
  turn.dropSource('first');
  expect(sendRealtimeInput).toHaveBeenLastCalledWith({ activityEnd: {} });
  respond('Mira, withdrawn question');
  expect(output).not.toHaveBeenCalled();
  turn.push('second', speech, 701);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('Mira, current question');
  expect(output).toHaveBeenCalledOnce();
  turn.close();
});

it('resumes the buffered reply at the next packet after settlement and renewal', () => {
  vi.useFakeTimers();
  let current = true;
  const { turn, respond, output } = controller(() => current);
  turn.push('speaker', speech, 1);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('Mira, answer this', btoa('a'.repeat(1920)));
  expect(output).toHaveBeenCalledOnce();
  current = false;
  turn.suspendPlayback();
  vi.advanceTimersByTime(100);
  expect(output).toHaveBeenCalledOnce();
  current = true;
  turn.resumePlayback();
  vi.advanceTimersByTime(40);
  expect(output).toHaveBeenCalledTimes(2);
  turn.close();
});

it('awaits a response from activityEnd until the provider completes the turn', () => {
  vi.useFakeTimers();
  const { turn, respond } = controller();
  expect(turn.awaitingResponse).toBe(false);
  turn.push('first', speech, 1);
  // Still taking input: nothing is owed by the provider yet.
  expect(turn.awaitingResponse).toBe(false);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  expect(turn.awaitingResponse).toBe(true);
  respond('Mira, are you there?');
  expect(turn.awaitingResponse).toBe(false);
});

it('ignores resumePlayback while the lease is not current and resumes once renewed', () => {
  vi.useFakeTimers();
  let current = true;
  const { turn, respond, output } = controller(() => current);
  turn.push('speaker', speech, 1);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('Mira, answer this', btoa('a'.repeat(1920)));
  expect(output).toHaveBeenCalledOnce();

  current = false;
  turn.suspendPlayback();
  turn.resumePlayback();
  vi.advanceTimersByTime(60);
  expect(output).toHaveBeenCalledOnce();

  current = true;
  turn.resumePlayback();
  vi.advanceTimersByTime(40);
  expect(output).toHaveBeenCalledTimes(2);
  turn.close();
});

it('retains a model reply that arrives while playback is suspended during settlement', () => {
  vi.useFakeTimers();
  let current = true;
  const { turn, respond, output } = controller(() => current);
  turn.push('speaker', speech, 1);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);

  current = false;
  turn.suspendPlayback();
  respond('Mira, settle this', btoa('a'.repeat(1920)));
  expect(output).not.toHaveBeenCalled();

  current = true;
  turn.resumePlayback();
  expect(output).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(40);
  expect(output).toHaveBeenCalledTimes(2);
  turn.close();
});

it('treats speech during playback as a follow-up only for the playback speaker', () => {
  vi.useFakeTimers();
  const { turn, respond, output } = controller();
  turn.push('alice', speech, 1);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('Mira, start', btoa('a'.repeat(1920)));
  expect(output).toHaveBeenCalledOnce();

  // Another speaker talking while Mira answers Alice is not treated as addressed.
  turn.push('bob', speech, 750);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  expect(output).toHaveBeenCalledTimes(2);
  respond('Just a side comment', 'AhA=');
  expect(output).toHaveBeenCalledTimes(2);

  // Alice talking back while Mira answers Alice continues the conversation.
  turn.push('alice', speech, 1500);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('Mira, another', btoa('a'.repeat(1920)));
  expect(output).toHaveBeenCalledTimes(3);
  turn.push('alice', speech, 2200);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  expect(output).toHaveBeenCalledTimes(4);
  respond('Keep going', 'AhA=');
  expect(output).toHaveBeenCalledTimes(5);
  turn.close();
});

it('clears active playback on dropSource only when the dropped speaker owns it', () => {
  vi.useFakeTimers();
  const { turn, respond, output } = controller();
  turn.push('alice', speech, 1);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('Mira, keep talking', btoa('a'.repeat(1920)));
  expect(output).toHaveBeenCalledOnce();

  turn.dropSource('bob');
  vi.advanceTimersByTime(40);
  expect(output).toHaveBeenCalledTimes(2);

  turn.push('alice', speech, 1000);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('Mira, stop if I drop', btoa('a'.repeat(1920)));
  expect(output).toHaveBeenCalledTimes(3);

  turn.dropSource('alice');
  vi.advanceTimersByTime(40);
  expect(output).toHaveBeenCalledTimes(3);
  turn.close();
});
