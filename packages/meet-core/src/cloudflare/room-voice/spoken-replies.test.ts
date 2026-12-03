import { afterEach, expect, it, vi } from 'vitest';
import type { RoomVoiceTicket } from './contracts';
import type { VoiceEnvironment } from './session-types';
import { spokenMiraReplies } from './spoken-replies';
import {
  ROOM_VOICE_SILENCE_MS,
  ROOM_VOICE_SUSTAINED_FRAMES,
  RoomVoiceTurn,
} from './turn';

const request = vi.hoisted(() =>
  vi.fn(async (): Promise<{ accepted?: boolean; notify?: true }> => ({
    accepted: true,
  }))
);
vi.mock('./room', () => ({ roomVoiceRequest: request }));
afterEach(() => {
  vi.useRealTimers();
  request.mockReset();
  request.mockResolvedValue({ accepted: true });
});

function fixture() {
  vi.useFakeTimers();
  const fences = new Map([['mic-session/speaker-audio', 'transcript-fence']]);
  const sink = spokenMiraReplies(
    {} as VoiceEnvironment,
    {} as RoomVoiceTicket,
    () => fences,
    () => true
  );
  const output = vi.fn(() => true);
  const turn = new RoomVoiceTurn(
    { sendRealtimeInput: vi.fn(), close: vi.fn() },
    () => true,
    () => 'proactive',
    output,
    vi.fn(),
    vi.fn(),
    sink
  );
  const speech = Uint8Array.of(0, 16);
  const source = 'mic-session/speaker-audio';
  function question(finished: boolean) {
    turn.push(source, speech, Date.now());
    vi.advanceTimersByTime(ROOM_VOICE_SILENCE_MS);
    turn.message({
      serverContent: {
        inputTranscription: { text: 'What is two plus two?', finished },
        outputTranscription: { text: 'It is four.' },
        turnComplete: true,
      },
    });
  }
  return { fences, output, question, turn, speech };
}

it('posts only the completed caption after the hold, without playing or dispatching it early', () => {
  const f = fixture();
  f.question(true);
  vi.advanceTimersByTime(7_999);
  expect(f.output).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(request).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    expect.anything(),
    'spoken-answer',
    {
      answer: expect.objectContaining({
        caption: 'It is four.',
        fence: 'transcript-fence',
        source: { sessionId: 'mic-session', trackName: 'speaker-audio' },
      }),
    }
  );
  expect(JSON.stringify(request.mock.calls)).not.toContain(
    'What is two plus two?'
  );
  f.turn.close();
});

it.each([
  'unfinished transcript',
  'other microphone',
  'withdrawal',
  'pause',
] as const)('avoids a room post after %s', (condition) => {
  const f = fixture();
  f.question(condition !== 'unfinished transcript');
  if (condition === 'other microphone')
    for (let frame = 0; frame < ROOM_VOICE_SUSTAINED_FRAMES; frame += 1)
      f.turn.push('other-mic/audio', f.speech, Date.now() + frame * 20);
  if (condition === 'withdrawal') f.fences.clear();
  if (condition === 'pause') f.turn.pause();
  vi.advanceTimersByTime(8_000);
  if (condition !== 'withdrawal') expect(request).not.toHaveBeenCalled();
  else
    expect(request).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.anything(),
      'spoken-missed',
      { source: 'mic-session/speaker-audio', turnId: expect.any(String) }
    );
  f.turn.close();
});

it('still posts after a brief click on another microphone', () => {
  const f = fixture();
  f.question(true);
  f.turn.push('other-mic/audio', f.speech, Date.now());
  f.turn.push('other-mic/audio', Uint8Array.of(0, 0), Date.now() + 20);
  vi.advanceTimersByTime(8_000);
  expect(request).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    'spoken-answer',
    expect.anything()
  );
  f.turn.close();
});

it('privately reports a refused post using only the source and turn identifier', async () => {
  request.mockResolvedValueOnce({ notify: true });
  const f = fixture();
  f.question(true);
  await vi.advanceTimersByTimeAsync(8_000);
  expect(request).toHaveBeenNthCalledWith(
    2,
    expect.anything(),
    expect.anything(),
    'spoken-missed',
    { source: 'mic-session/speaker-audio', turnId: expect.any(String) }
  );
  f.turn.close();
});

it('never attributes a later provider turn after an unfinished transcript', () => {
  const f = fixture();
  f.question(false);
  f.question(true);
  vi.advanceTimersByTime(8_000);
  expect(request).not.toHaveBeenCalled();
  f.turn.close();
});
