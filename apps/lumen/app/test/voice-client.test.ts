import { describe, expect, test } from 'bun:test';
import { enLiveTalk } from '../src/ui/i18n/en-live-talk';
import { viLiveTalk } from '../src/ui/i18n/vi-live-talk';
import { withLookup } from '../src/ui/lib/live-records';
import { enVoice } from '../src/ui/i18n/en-voice';
import { viVoice } from '../src/ui/i18n/vi-voice';
import { openMicrophone } from '../src/ui/lib/voice-audio';
import { decodePcm, encodeBase64, encodeWav, joinPcm, pcmBytes, Resampler } from '../src/ui/lib/voice-pcm';
import { addSpeech, type SpokenTurn, transcriptText } from '../src/ui/lib/voice-transcript';
import { microphoneNote } from '../src/ui/voice-preferences';
import { audioType } from '../src/voice/types';

describe('microphone audio', () => {
  test('keeps its length at 16 kHz whatever the device rate or block size', () => {
    for (const rate of [8_000, 16_000, 44_100, 48_000]) {
      const resampler = new Resampler(rate);
      let total = 0;
      for (let left = rate; left > 0; left -= 2048) total += resampler.push(new Float32Array(Math.min(2048, left)).fill(0.5)).length;
      expect(Math.abs(total - 16_000)).toBeLessThanOrEqual(1);
    }
  });

  test('clips instead of wrapping around', () => {
    const output = new Resampler(16_000).push(new Float32Array([2, -2, 0]));
    expect([...output]).toEqual([0x7fff, -0x8000, 0]);
  });

  test('survives the trip through base64 as little-endian samples', () => {
    const samples = new Int16Array([0, 1, -1, 0x7fff, -0x8000]);
    expect([...pcmBytes(new Int16Array([0x0102]))]).toEqual([2, 1]);
    expect([...decodePcm(encodeBase64(pcmBytes(samples)))].map((value) => Math.round(value * 0x8000))).toEqual([...samples]);
  });

  test('writes a 16 kHz mono WAV', () => {
    const wav = encodeWav([new Int16Array([1, 2]), new Int16Array([3])]);
    const view = new DataView(wav.buffer);
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe('RIFF');
    expect(new TextDecoder().decode(wav.slice(8, 16))).toBe('WAVEfmt ');
    expect([view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true), view.getUint32(40, true)]).toEqual([1, 16_000, 16, 6]);
    expect(wav).toHaveLength(50);
    expect([...joinPcm([new Int16Array([1]), new Int16Array([2, 3])])]).toEqual([1, 2, 3]);
  });

  test('accepts only audio types Gemini Transcribe lists', () => {
    expect(audioType('Memo.M4A')).toBe('audio/m4a');
    for (const name of ['clip.mp4', 'constructor', 'notes.txt', '']) expect(audioType(name)).toBeUndefined();
  });
});

describe('talk transcript', () => {
  test('keeps the question above the answer when Google reports it late', () => {
    let turns: SpokenTurn[] = [];
    turns = addSpeech(turns, 0, 'model', 'Hi');
    turns = addSpeech(turns, 0, 'user', 'Hello');
    turns = addSpeech(turns, 0, 'model', ' there');
    expect(transcriptText(turns, { user: 'You', model: 'Gemini' })).toBe('You: Hello\nGemini: Hi there');
  });
});

test('a lookup is shown once, as it is now', () => {
  const lookup = { id: 1, exchange: 0, kind: 'search', state: 'running', records: [] } as const;
  const next = { ...lookup, id: 2 };
  const shown = withLookup(withLookup(withLookup([], { ...lookup, records: [] }), { ...next, records: [] }), { ...lookup, state: 'none', records: [] });
  expect(shown.map(({ id, state }) => [id, state])).toEqual([[1, 'none'], [2, 'running']]);
});

test('the desktop app asks for a click when it saw no press, and the microphone stays closed', async () => {
  const shown = globalThis as { window?: unknown };
  const devices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let opened = 0;
  const refused = Object.assign(new Error('no'), { name: 'NotAllowedError' });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { opened++; throw refused; } } });
  const code = async (answer?: boolean) => {
    Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: answer === undefined ? {} : { lumenMicrophone: async () => answer } });
    return openMicrophone({} as AudioContext, new AbortController().signal, { onAudio() {}, onLost() {}, onInstead() {} }).then(() => '', (error) => error.code);
  };
  try {
    expect(await code(false)).toBe('voice_mic_press');
    expect(opened).toBe(0);
    expect(await code(true)).toBe('voice_mic_app');
    expect(await code()).toBe('voice_mic_denied');
    expect(opened).toBe(2);
  } finally {
    if (before) Object.defineProperty(globalThis, 'window', before); else delete shown.window;
    if (devices) Object.defineProperty(navigator, 'mediaDevices', devices);
    else delete (navigator as { mediaDevices?: unknown }).mediaDevices;
  }
});

test('a talk that Lumen ended by itself names every cause of it', () => {
  // It also ends when the window is hidden or a message is read aloud, and then nobody left the page.
  expect(enVoice['voice.ended.hidden']).toMatch(/closed.*hidden.*read a message aloud/);
  expect(viVoice['voice.ended.hidden']).toMatch(/đóng.*hiển thị.*đọc một tin nhắn/);
});

test('both languages have every voice message, with the same values to fill in', () => {
  const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const [en, vi] of [[enVoice, viVoice], [enLiveTalk, viLiveTalk]] as Record<string, string>[][]) {
    expect(Object.keys(vi!).sort()).toEqual(Object.keys(en!).sort());
    for (const key of Object.keys(en!)) {
      expect(vi![key]!.trim()).not.toBe('');
      expect(slots(vi![key]!)).toEqual(slots(en![key]!));
    }
  }
});

test('what to do with the microphone permission is said once, and only in the Mac app', () => {
  const kept = new Map<string, string>();
  const global = globalThis as Record<string, unknown>;
  const before = { window: global.window, localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage') };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) } });
  try {
    global.window = {};
    expect(microphoneNote()).toBe(false);
    expect(kept.size).toBe(0);
    global.window = { lumenMicrophone: async () => true };
    expect([microphoneNote(), microphoneNote()]).toEqual([true, false]);
  } finally {
    if (before.window === undefined) delete global.window; else global.window = before.window;
    if (before.localStorage) Object.defineProperty(globalThis, 'localStorage', before.localStorage); else delete global.localStorage;
  }
});
