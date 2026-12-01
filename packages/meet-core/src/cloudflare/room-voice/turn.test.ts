import { afterEach, expect, it, vi } from 'vitest';
import { containsMiraWake, RoomVoiceTurn } from './turn';

const speech = Uint8Array.of(0, 16);

function controller() {
  const output = vi.fn();
  const caption = vi.fn();
  const sendRealtimeInput = vi.fn();
  const turn = new RoomVoiceTurn(
    { sendRealtimeInput, close: vi.fn() },
    () => true,
    () => 'addressed',
    output,
    caption,
    vi.fn()
  );
  const respond = (text: string) =>
    turn.message({
      serverContent: {
        inputTranscription: { text },
        outputTranscription: { text: 'Hello' },
        modelTurn: {
          parts: [
            { inlineData: { data: 'AhA=', mimeType: 'audio/pcm;rate=24000' } },
          ],
        },
        turnComplete: true,
      },
    });
  return { turn, respond, output, caption, sendRealtimeInput };
}

afterEach(() => vi.useRealTimers());

it('recognizes Mira as a name on word boundaries', () => {
  expect(containsMiraWake('Mira, cho mình hỏi')).toBe(true);
  expect(containsMiraWake('A miracle')).toBe(false);
});

it('holds the floor until silence and refuses unaddressed model audio', () => {
  vi.useFakeTimers();
  const { turn, respond, output, caption, sendRealtimeInput } = controller();
  turn.push('first', speech, 1);
  turn.push('second', speech, 2);
  expect(sendRealtimeInput).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(700);
  expect(sendRealtimeInput).toHaveBeenLastCalledWith({ activityEnd: {} });
  respond('Just talking');
  expect(output).not.toHaveBeenCalled();
  expect(caption).not.toHaveBeenCalled();

  turn.push('second', speech, 701);
  vi.advanceTimersByTime(700);
  respond('Mira, can you help?');
  expect(output).toHaveBeenCalledOnce();
  expect(caption).toHaveBeenCalledWith('Hello', true);
  vi.advanceTimersByTime(20);
  expect(caption).toHaveBeenLastCalledWith(undefined, false);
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
  vi.advanceTimersByTime(700);
  respond('Mira, new question');
  expect(output).toHaveBeenCalledOnce();
  turn.close();
});
