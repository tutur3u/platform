import { describe, expect, test } from 'bun:test';
import { enVoice } from '../src/ui/i18n/en-voice';
import { viVoice } from '../src/ui/i18n/vi-voice';
import { decodePcm, encodeBase64, encodeWav, joinPcm, pcmBytes, Resampler } from '../src/ui/lib/voice-pcm';
import { addSpeech, nextExchange, type SpokenTurn, transcriptText } from '../src/ui/lib/voice-transcript';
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

  test('an interruption starts one new exchange, not two', () => {
    let turns = addSpeech([], 0, 'model', 'Long answer');
    let exchange = nextExchange(turns, 0);
    turns = addSpeech(turns, exchange, 'user', 'Wait');
    exchange = nextExchange(turns, exchange);
    turns = addSpeech(turns, exchange, 'user', ' a moment');
    expect(turns.map((turn) => turn.text)).toEqual(['Long answer', 'Wait a moment']);
  });
});

test('both languages have every voice message, with the same values to fill in', () => {
  const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  expect(Object.keys(viVoice).sort()).toEqual(Object.keys(enVoice).sort());
  for (const key of Object.keys(enVoice) as (keyof typeof enVoice)[]) {
    expect(viVoice[key].trim()).not.toBe('');
    expect(slots(viVoice[key])).toEqual(slots(enVoice[key]));
  }
});
