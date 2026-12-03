import { afterEach, expect, it, vi } from 'vitest';
import type { SpokenMiraReplies } from './spoken-replies';
import {
  containsMiraWake,
  ROOM_VOICE_SILENCE_MS,
  ROOM_VOICE_SUSTAINED_FRAMES,
  RoomVoiceTurn,
} from './turn';

const speech = Uint8Array.of(0, 16);
const quiet = Uint8Array.of(0, 0);
const audio = btoa('a'.repeat(3840 * 3));

function room(
  options: {
    mode?: 'addressed' | 'proactive';
    current?: () => boolean;
    spoken?: SpokenMiraReplies;
  } = {}
) {
  const output = vi.fn(() => true);
  const caption = vi.fn();
  const sendRealtimeInput = vi.fn();
  const turn = new RoomVoiceTurn(
    { sendRealtimeInput, close: vi.fn() },
    options.current ?? (() => true),
    () => options.mode ?? 'addressed',
    output,
    caption,
    vi.fn(),
    options.spoken
  );
  const respond = (heard: string, data = audio) =>
    turn.message({
      serverContent: {
        inputTranscription: { text: heard, finished: true },
        outputTranscription: { text: 'Answer' },
        modelTurn: {
          parts: [{ inlineData: { data, mimeType: 'audio/pcm;rate=24000' } }],
        },
        turnComplete: true,
      },
    });
  const speak = (source: string, frames: number, at = Date.now()) => {
    for (let index = 0; index < frames; index += 1)
      turn.push(source, speech, at + index * 20);
  };
  const starts = () =>
    sendRealtimeInput.mock.calls.filter(([input]) => 'activityStart' in input)
      .length;
  return { turn, respond, speak, starts, output, caption, sendRealtimeInput };
}

afterEach(() => vi.useRealTimers());

it('recognizes how speech recognition commonly spells Mira', () => {
  for (const heard of ['Myra, help', 'Meera what time', 'Hey Mirra', 'mirah?'])
    expect(containsMiraWake(heard)).toBe(true);
  for (const heard of ['a miracle', 'the mirror', 'admiral', 'Amira said'])
    expect(containsMiraWake(heard)).toBe(false);
});

it('answers after another person talks while Mira is still thinking', () => {
  vi.useFakeTimers();
  const { turn, respond, speak, starts, output } = room();
  speak('asker', 3);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  // A neighbour keeps talking for well over the floor threshold.
  speak('neighbour', ROOM_VOICE_SUSTAINED_FRAMES * 2);
  respond('Mira, what time is it in Hanoi?');
  expect(output).toHaveBeenCalled();
  // Their speech was kept and became the next turn, not dropped.
  expect(starts()).toBe(2);
  turn.close();
});

it('answers the whole question when the asker pauses mid-sentence', () => {
  vi.useFakeTimers();
  const { turn, respond, speak, starts, output } = room();
  speak('asker', 3);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  // "Mira, …" then the rest of the question while the provider thinks.
  speak('asker', ROOM_VOICE_SUSTAINED_FRAMES + 5);
  respond('Mira,');
  expect(output).not.toHaveBeenCalled();
  expect(starts()).toBe(2);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  // The remainder carries the address from its first half.
  respond('what is on the agenda today?');
  expect(output).toHaveBeenCalled();
  turn.close();
});

it('keeps playing through a short click and stops for sustained speech', () => {
  vi.useFakeTimers();
  const { turn, respond, speak, output } = room();
  speak('asker', 3);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('Mira, tell me a story', btoa('a'.repeat(3840 * 20)));
  expect(output).toHaveBeenCalledTimes(1);
  speak('neighbour', 4);
  turn.push('neighbour', quiet, Date.now() + 100);
  vi.advanceTimersByTime(100);
  const afterClick = output.mock.calls.length;
  expect(afterClick).toBeGreaterThan(1);
  speak('neighbour', ROOM_VOICE_SUSTAINED_FRAMES);
  vi.advanceTimersByTime(200);
  expect(output.mock.calls.length).toBe(afterClick);
  turn.close();
});

it('treats the asker’s next turn after an answer as part of the conversation', () => {
  vi.useFakeTimers();
  const { turn, respond, speak, output } = room();
  speak('asker', 3);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('Hey Mira, how are you?');
  vi.advanceTimersByTime(400);
  const answered = output.mock.calls.length;
  expect(answered).toBeGreaterThan(0);
  speak('asker', 3);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('And what should we do next?');
  expect(output.mock.calls.length).toBeGreaterThan(answered);
  vi.advanceTimersByTime(400);
  const followed = output.mock.calls.length;
  // Someone else does not inherit the asker's conversation.
  speak('neighbour', 3);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('What do you think?');
  expect(output.mock.calls.length).toBe(followed);
  turn.close();
});

it.each(['Hey Mira', 'Myra', 'okay Mira'])(
  'treats a standalone "%s" as a wake for the next turn',
  (wake) => {
    vi.useFakeTimers();
    const { turn, respond, speak, output } = room();
    speak('asker', 3);
    vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
    respond(wake, '');
    vi.advanceTimersByTime(6000);
    speak('asker', 3);
    vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
    respond('what is two plus two?');
    expect(output).toHaveBeenCalled();
    turn.close();
  }
);

it('does not drop a question whose silence ends during a billing settlement', () => {
  vi.useFakeTimers();
  let current = true;
  const { turn, respond, speak, sendRealtimeInput, output } = room({
    current: () => current,
  });
  speak('asker', 3);
  current = false;
  turn.suspendPlayback();
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS * 2);
  expect(sendRealtimeInput).not.toHaveBeenCalledWith({ activityEnd: {} });
  current = true;
  turn.resumePlayback();
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  expect(sendRealtimeInput).toHaveBeenLastCalledWith({ activityEnd: {} });
  respond('Mira, are you there?');
  expect(output).toHaveBeenCalled();
  turn.close();
});

it.each([
  ['no fence', undefined, 'granted'],
  ['an older fence', 'old', 'renewed'],
] as const)(
  'does not post held speech captured under %s after consent changes',
  (_, before, after) => {
    vi.useFakeTimers();
    let fence: string | undefined = before;
    const stage = vi.fn(() => true);
    const spoken: SpokenMiraReplies = {
      cancel: vi.fn(),
      fence: () => fence,
      stage,
    };
    const { turn, speak, respond } = room({ mode: 'proactive', spoken });
    speak('asker', 3);
    vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
    // Someone speaks while Mira answers; consent changes before replay.
    speak('neighbour', 3);
    fence = after;
    respond('Mira, first question');
    vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
    respond('What is the plan for the release this week?');
    expect(stage).not.toHaveBeenCalled();
    turn.close();
  }
);

it('posts held speech when its capture fence still holds', () => {
  vi.useFakeTimers();
  const stage = vi.fn(() => true);
  const spoken: SpokenMiraReplies = {
    cancel: vi.fn(),
    fence: () => 'fence',
    stage,
  };
  const { turn, speak, respond } = room({ mode: 'proactive', spoken });
  speak('asker', 3);
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  speak('neighbour', 3);
  respond('Mira, first question');
  vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
  respond('What is the plan for the release this week?');
  expect(stage).toHaveBeenCalledWith(
    expect.objectContaining({ source: 'neighbour', fence: 'fence' })
  );
  turn.close();
});

it('cancels a held spoken answer only when someone takes the floor', () => {
  vi.useFakeTimers();
  const cancel = vi.fn();
  const spoken: SpokenMiraReplies = {
    cancel,
    fence: () => 'fence',
    stage: () => true,
  };
  const { turn, speak } = room({ mode: 'proactive', spoken });
  speak('neighbour', 3);
  turn.push('neighbour', quiet, Date.now() + 60);
  expect(cancel).not.toHaveBeenCalled();
  speak('neighbour', ROOM_VOICE_SUSTAINED_FRAMES, Date.now() + 80);
  expect(cancel).toHaveBeenCalled();
  turn.close();
});
