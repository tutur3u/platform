import { describe, expect, test } from 'bun:test';
import { answerParts } from '../src/ui/lib/answer-parts';

const texts = (text: string) => answerParts(text).map((part) => part.text);
const SHORT = 'The walk starts at nine at the harbour gate [1].';
const LONG = `${'The crew checked the ropes and the planks before noon. '.repeat(4).trim()}`;
const LIST = '- ropes\n- planks\n- paint';
const TABLE = '| What | When |\n| --- | --- |\n| Ropes | May |';

describe('an answer in several bubbles', () => {
  test('the answer first, then what belongs to it', () => {
    expect(texts(`${SHORT}\n\n${LONG}\n\nBring a coat [2].`)).toEqual([SHORT, LONG, 'Bring a coat [2].']);
    expect(texts('Cuộc đi dạo bắt đầu lúc chín giờ ở cổng cảng [1].\n\nĐường đi dài ba cây số.')).toHaveLength(2);
  });

  test.each([
    ['one paragraph', LONG],
    ['a beginning that is too short', 'Yes.\n\nBoth of them come along to the harbour.'],
    ['a list', `These are the things that are still missing for it:\n\n${LIST}\n\n- a last one`],
    ['a list after a sentence', `The crew still needs a few things for the boat.\n\n${LIST}`],
    ['a table', `The crew still needs a few things for the boat.\n\n${TABLE}`],
    ['a table without bars at its edges', 'The crew still needs a few things for the boat.\n\nWhat | When\n--- | ---\nRopes | May'],
    ['code with an empty line and a heading in it', `The crew still needs a few things for the boat.\n\n\`\`\`sh\n# first\n\nsecond line of it\n\`\`\``],
    ['a formula', 'The crew still needs a few things for the boat.\n\n$$\na\n\nb\n$$'],
    ['a quote', 'The crew still needs a few things for the boat.\n\n> We leave at nine.'],
    ['a line that says what follows', 'The crew still needs a few things for the boat, namely these:\n\nRopes and planks.'],
    ['numbered items with text of their own', '1. **Ropes for the front of the boat**\n\nThey are in the shed.\n\n2. **Planks**\n\nThey are on the pier.'],
    ['a part that can be opened', '<details><summary>More about the boat and its crew</summary>\n\nThe ropes are in the shed.\n\n</details>'],
    ['nothing', ''],
  ])('%s stays whole', (_, text) => { expect(answerParts(text)).toEqual([{ start: 0, text }]); });

  test('a heading keeps what stands under it', () => {
    const [one, two] = [`## Ropes\n\n${LONG}\n\n${LONG}\n\n${TABLE}`, `## Planks\n\n${LIST}\n\nThey are on the pier.`];
    expect(texts(`${SHORT}\n\n${one}\n\n---\n\n${two}`)).toEqual([SHORT, one, two]);
    expect(texts(`# The boat and everything that belongs to it\n\n## Ropes\n\n${LONG}`)).toHaveLength(1);
  });

  test('never more than five, and nothing is lost', () => {
    const text = Array.from({ length: 30 }, (_, n) => `${n + 1} of them: ${LONG}`).join('\n\n');
    const parts = answerParts(text);
    expect(parts).toHaveLength(5);
    expect(parts.map((part) => part.text).join('\n\n')).toBe(text);
    for (const part of parts) expect(text.slice(part.start)).toStartWith(part.text);
  });

  test('a link defined at the end works in every bubble', () => {
    const [first, second] = texts(`${SHORT} See [the plan][a].\n\n${LONG}\n\n[a]: https://example.test/plan`);
    expect(first).toEndWith('\n\n[a]: https://example.test/plan');
    expect(second!.match(/\[a\]:/g)).toHaveLength(1);
  });

  test.each([
    ['a link', '[a]: https://example.test/plan'], ['a note', '[^1]: The plan of the harbour, second page.'],
  ])('the definition of %s begins no bubble, also while it is written', (_, line) => {
    const text = `${SHORT} See [the plan][a] and [^1].\n\n${line}`;
    for (let at = 1; at <= text.length; at += 1) expect(answerParts(text.slice(0, at), true)).toHaveLength(1);
    expect(texts(text)).toEqual([text]);
  });

  test('a bar begins or ends no bubble once the line has begun', () => {
    const table = `${SHORT} ${LONG}\n\nWhat | When\n--- | ---\nRopes | May`;
    for (let at = 1; at <= table.length; at += 1) expect(answerParts(table.slice(0, at), true)).toHaveLength(1);
    const sentence = `${SHORT}\n\nThe switch at the gate has two sides, on | off, and both of them work.`;
    let most = 0;
    for (let at = 1; at <= sentence.length; at += 1) {
      const count = answerParts(sentence.slice(0, at), true).length;
      expect(count).toBeGreaterThanOrEqual(most);
      most = count;
    }
    expect(texts(sentence)).toHaveLength(2);
    // A short last line waits only until the answer is complete.
    expect([answerParts(`${SHORT}\n\nBring a coat.`, true).length, answerParts(`${SHORT}\n\nBring a coat.`).length]).toEqual([1, 2]);
  });

  test('while it is written, a cut stays where it is and nothing turns into something else', () => {
    const text = `${SHORT}\n\n${LONG}\n\n**Bold** words begin this one. ${LONG}\n\n${LIST}\n\n1. one\n2. two\n\n## Planks\n\n${TABLE}\n\n12 of them are new. ${LONG}\n\n---\n\nThe end of it, with a coat.`;
    const whole = answerParts(text);
    expect(whole.length).toBeGreaterThan(3);
    let seen: number[] = [];
    for (let at = 1; at <= text.length; at += 1) {
      const starts = answerParts(text.slice(0, at), true).map((part) => part.start);
      expect(starts.slice(0, seen.length)).toEqual(seen);
      seen = starts;
    }
    expect(answerParts(text, true)).toEqual(whole);
    expect(seen).toEqual(whole.map((part) => part.start));
  });
});
