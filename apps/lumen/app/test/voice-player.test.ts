// How reply audio is played, with a made-up clock and no sound.
import { expect, test } from 'bun:test';
import { Player } from '../src/ui/lib/voice-audio';
import { encodeBase64, pcmBytes } from '../src/ui/lib/voice-pcm';

/** A piece of reply audio, 0.1 s long. */
const piece = (value: number) => encodeBase64(pcmBytes(new Int16Array(2_400).fill(value)));
const [WORDS, SILENCE] = [piece(9_000), piece(0)];

function player(natural: boolean) {
  const nodes: { at: number; stopped: boolean; onended: (() => void) | null }[] = [];
  const context = {
    currentTime: 0, destination: {},
    createBuffer: (_: number, length: number, rate: number) => ({ duration: length / rate, copyToChannel() {} }),
    createBufferSource() {
      const node = { at: 0, stopped: false, onended: null, connect() {}, disconnect() {}, start(at: number) { this.at = at; }, stop() { this.stopped = true; } };
      nodes.push(node);
      return node;
    },
  };
  const speaking: boolean[] = [];
  const made = new Player(context as unknown as AudioContext, (value) => { speaking.push(value); }, natural);
  return { made, context, nodes, speaking, left: () => nodes.filter(({ stopped }) => !stopped).length };
}

test('one after the other, everything is played, silence too', () => {
  const { made, nodes, left } = player(false);
  for (const data of [SILENCE, WORDS, SILENCE, SILENCE, SILENCE, SILENCE, WORDS]) made.play(data);
  expect(nodes).toHaveLength(7);
  made.giveWay();
  expect(left()).toBe(7);
  made.stop();
  expect(left()).toBe(0);
});

test('a natural talk catches up in the silence and never drops a word', () => {
  const { made, nodes, speaking } = player(true);
  for (let time = 0; time < 5; time += 1) made.play(SILENCE);
  // Silence alone is not speaking.
  expect(speaking).toEqual([]);
  for (let time = 0; time < 10; time += 1) made.play(WORDS);
  for (let time = 0; time < 20; time += 1) made.play(SILENCE);
  made.play(WORDS);
  expect(nodes).toHaveLength(11);
  expect(nodes.at(-1)!.at).toBeCloseTo(1.06, 5);
});

test('a short pause is kept, a long silence ends the reply', () => {
  const { made, context, nodes, speaking } = player(true);
  made.play(WORDS);
  for (let step = 1; step <= 20; step += 1) {
    context.currentTime = step * 0.1;
    for (const node of nodes) if (node.onended && node.at + 0.1 <= context.currentTime) { const ended = node.onended; node.onended = null; ended(); }
    made.play(SILENCE);
  }
  expect(speaking).toEqual([true, false]);
  expect(nodes.length).toBeLessThanOrEqual(7);
});

test('spoken over, only what is being said is finished', () => {
  const { made, context, nodes, left } = player(true);
  for (let time = 0; time < 20; time += 1) made.play(WORDS);
  context.currentTime = 0.5;
  made.giveWay();
  expect(left()).toBeLessThanOrEqual(8);
  expect(left()).toBeGreaterThanOrEqual(5);
  // What Gemini says next follows at once.
  made.play(WORDS);
  expect(nodes.at(-1)!.at).toBeLessThan(0.9);
});
