/** The words of a text as they are spoken, by their place in it. */
export const spokenWords = (text: string) => [...text.matchAll(/\S+/g)].filter(([word]) => /[\p{L}\p{N}]/u.test(word))
  .map((match) => ({ text: match[0], at: match.index }));

/** About how many syllables a word has. A Vietnamese word written apart is one syllable; a digit is read as a word. */
function weight(word: string) {
  const digits = word.match(/\p{N}/gu)?.length ?? 0;
  const plain = word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return 0.35 + digits * 1.2 + (plain.replace(/(?<=[a-z]{2})e(?=\W*$)/, '').match(/[aeiouy]+/g)?.length ?? 0);
}

const FRAME_MS = 10;
/** Quieter than this part of the loudest moment is a pause. */
const QUIET = 0.02;
const PAUSE_MS = 90;

/** The stretches between pauses, in milliseconds. */
function voiced(samples: Int16Array, rate: number) {
  const size = Math.round(rate * FRAME_MS / 1000);
  const levels: number[] = [];
  for (let from = 0; from < samples.length; from += size) {
    let peak = 0;
    for (let at = from; at < Math.min(from + size, samples.length); at += 1) peak = Math.max(peak, Math.abs(samples[at]!));
    levels.push(peak);
  }
  const floor = levels.reduce((most, level) => Math.max(most, level), 0) * QUIET;
  const parts: { from: number; to: number }[] = [];
  levels.forEach((level, index) => {
    if (level <= floor) return;
    const from = index * FRAME_MS;
    const last = parts.at(-1);
    if (last && from - last.to < PAUSE_MS) last.to = from + FRAME_MS;
    else parts.push({ from, to: from + FRAME_MS });
  });
  return parts;
}

/**
 * When each word of `text` starts, in seconds. macOS does not say, so this is an estimate: each word
 * gets time by its syllables, and the pauses in the sound are matched with the marks in the text.
 */
export function wordTimes(text: string, samples: Int16Array, rate: number): number[] {
  const words = spokenWords(text);
  const parts = voiced(samples, rate);
  if (!words.length || !parts.length) return words.map(() => 0);
  const weights = words.map((word) => weight(word.text));
  const total = weights.reduce((sum, value) => sum + value, 0);
  const speech = parts.reduce((sum, part) => sum + part.to - part.from, 0);
  // Where in the speech, without its pauses, each word would start.
  const plain: number[] = [];
  let before = 0;
  for (const value of weights) { plain.push(before / total * speech); before += value; }
  // The speech that has passed at each pause.
  const pauses: { spoken: number }[] = [];
  let spoken = 0;
  for (const part of parts.slice(0, -1)) { spoken += part.to - part.from; pauses.push({ spoken }); }
  // A word after a mark starts at the pause nearest to where it would. Both lists only go forward.
  const anchors = [{ word: 0, spoken: 0 }];
  let next = 0;
  for (let index = 1; index < words.length; index += 1) {
    if (!/[.!?:;,…]["”’)]*$/.test(words[index - 1]!.text)) continue;
    const last = anchors.at(-1)!;
    // From the last mark that matched, so that errors do not add up.
    const rest = total - weights.slice(0, last.word).reduce((sum, value) => sum + value, 0);
    const guess = last.spoken + weights.slice(last.word, index).reduce((sum, value) => sum + value, 0) / rest * (speech - last.spoken);
    let best = -1;
    for (let at = next; at < pauses.length; at += 1) {
      const distance = Math.abs(pauses[at]!.spoken - guess);
      if (distance < 900 && (best < 0 || distance < Math.abs(pauses[best]!.spoken - guess))) best = at;
    }
    if (best < 0) continue;
    anchors.push({ word: index, spoken: pauses[best]!.spoken });
    next = best + 1;
  }
  anchors.push({ word: words.length, spoken: speech });
  const starts: number[] = [];
  for (let at = 0; at + 1 < anchors.length; at += 1) {
    const [from, to] = [anchors[at]!, anchors[at + 1]!];
    const sum = weights.slice(from.word, to.word).reduce((all, value) => all + value, 0);
    let passed = 0;
    for (let word = from.word; word < to.word; word += 1) {
      starts.push(from.spoken + passed / sum * (to.spoken - from.spoken));
      passed += weights[word]!;
    }
  }
  // Back to the clock of the sound, with its pauses.
  return starts.map((start) => {
    let left = start;
    for (const part of parts) {
      const length = part.to - part.from;
      if (left < length) return (part.from + left) / 1000;
      left -= length;
    }
    return parts.at(-1)!.to / 1000;
  });
}

/** Of 32,767. The loudest moment of a voice, also a quiet one, is far above this. */
const HEARD = 32;

/** Whether a WAV file is whole but holds no sound at all, not even a quiet one: no samples, or only ones near zero. */
export function isSilent(file: Uint8Array): boolean {
  if (String.fromCharCode(...file.subarray(0, 4)) !== 'RIFF') return false;
  const { samples, whole } = wavSound(file);
  return whole && samples.every((sample) => Math.abs(sample) < HEARD);
}

/** The samples of a WAV file as macOS writes it: 16 bit, one channel, with other parts before the sound. `whole`: the part with the sound is there to its end, also when it is empty. */
export function wavSound(file: Uint8Array): { samples: Int16Array; rate: number; whole: boolean } {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let rate = 22_050;
  for (let at = 12; at + 8 <= file.length;) {
    const name = String.fromCharCode(...file.subarray(at, at + 4));
    const size = view.getUint32(at + 4, true);
    if (name === 'fmt ') rate = view.getUint32(at + 12, true);
    // `slice` of a Buffer copies nothing: its `buffer` would be the whole file, header and all.
    if (name === 'data') return { samples: new Int16Array(new Uint8Array(file.subarray(at + 8, at + 8 + Math.min(size, file.length - at - 8) & ~1)).buffer), rate, whole: at + 8 + size <= file.length };
    at += 8 + size + size % 2;
  }
  return { samples: new Int16Array(), rate, whole: false };
}
