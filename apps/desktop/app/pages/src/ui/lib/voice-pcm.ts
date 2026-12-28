import { LIVE_INPUT_RATE } from '../../voice/types';

/** Averages microphone samples down to 16 kHz, carrying the remainder between blocks. */
export class Resampler {
  private readonly step: number;
  private sum = 0;
  private samples = 0;
  private position = 0;

  constructor(inputRate: number, outputRate = LIVE_INPUT_RATE) {
    this.step = outputRate / inputRate;
  }

  push(input: Float32Array): Int16Array<ArrayBuffer> {
    const output = new Int16Array(Math.ceil(input.length * this.step) + 1);
    let length = 0;
    for (const sample of input) {
      this.sum += sample;
      this.samples += 1;
      this.position += this.step;
      // More than one output sample is due only when the microphone is below 16 kHz.
      while (this.position >= 1) {
        this.position -= 1;
        const value = Math.max(-1, Math.min(1, this.samples ? this.sum / this.samples : sample));
        output[length++] = Math.round(value * (value < 0 ? 0x8000 : 0x7fff));
        this.sum = 0;
        this.samples = 0;
      }
    }
    return output.slice(0, length);
  }
}

/** 0 to 1, for the level bar. */
export function loudness(input: Float32Array) {
  let sum = 0;
  for (const sample of input) sum += sample * sample;
  return Math.min(1, Math.sqrt(sum / (input.length || 1)) * 5);
}

export function joinPcm(chunks: Int16Array[]) {
  const joined = new Int16Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
}

/** Little-endian whatever the machine, as Gemini expects. */
export function pcmBytes(pcm: Int16Array) {
  const bytes = new Uint8Array(pcm.length * 2);
  const view = new DataView(bytes.buffer);
  pcm.forEach((sample, index) => view.setInt16(index * 2, sample, true));
  return bytes;
}

export function encodeBase64(bytes: Uint8Array) {
  let text = '';
  for (let start = 0; start < bytes.length; start += 0x8000) text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(text);
}

/** Base64 16-bit PCM to the samples an audio buffer takes. */
export function decodePcm(data: string): Float32Array<ArrayBuffer> {
  const text = atob(data);
  const samples = new Float32Array(Math.floor(text.length / 2));
  for (let index = 0; index < samples.length; index += 1) {
    const value = text.charCodeAt(index * 2) | (text.charCodeAt(index * 2 + 1) << 8);
    samples[index] = (value >= 0x8000 ? value - 0x10000 : value) / 0x8000;
  }
  return samples;
}

export const decodeBase64 = (data: string) => Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));

/** A 16 kHz mono WAV file. `follows`: so many bytes of sound are put behind it. */
export function encodeWav(chunks: Int16Array[], follows = 0): Uint8Array<ArrayBuffer> {
  const audio = pcmBytes(joinPcm(chunks));
  const file = new Uint8Array(44 + audio.length);
  const view = new DataView(file.buffer);
  const text = (offset: number, value: string) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + audio.length + follows, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, LIVE_INPUT_RATE, true);
  view.setUint32(28, LIVE_INPUT_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, audio.length + follows, true);
  file.set(audio, 44);
  return file;
}
