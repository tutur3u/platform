import { describe, expect, it } from 'vitest';
import { activeHeadingIndex, outlineHeadings } from './document-outline-model';
import { peerNames } from './docs-peers';

type Fake = {
  type: { name: string };
  attrs: Record<string, unknown>;
  textContent: string;
};

function fakeDoc(nodes: [Fake, number][]) {
  return {
    descendants(visit: (node: Fake, pos: number) => boolean | undefined) {
      for (const [node, pos] of nodes) visit(node, pos);
    },
  };
}
const heading = (level: number, textContent: string): Fake => ({
  type: { name: 'heading' },
  attrs: { level },
  textContent,
});

describe('outlineHeadings', () => {
  it('keeps levels 1 to 3 with text, in order', () => {
    const doc = fakeDoc([
      [heading(1, 'Intro'), 0],
      [{ type: { name: 'paragraph' }, attrs: {}, textContent: 'x' }, 7],
      [heading(4, 'Deep'), 10],
      [heading(2, '  '), 20],
      [heading(3, ' Notes  here '), 30],
    ]);
    expect(outlineHeadings(doc)).toEqual([
      { level: 1, text: 'Intro', pos: 0 },
      { level: 3, text: 'Notes here', pos: 30 },
    ]);
  });
});

describe('activeHeadingIndex', () => {
  it('marks the last heading above the reading line', () => {
    expect(activeHeadingIndex([100, 300, 900], 400)).toBe(1);
    expect(activeHeadingIndex([500, 900], 400)).toBe(0);
    expect(activeHeadingIndex([], 400)).toBe(0);
  });
});

describe('peerNames', () => {
  it('lists other named clients and skips self and nameless states', () => {
    const states = new Map<number, Record<string, unknown>>([
      [1, { user: { name: 'Self' } }],
      [2, { user: { name: ' QA Writer ' } }],
      [3, { user: { color: '#000' } }],
      [4, {}],
    ]);
    expect(peerNames(states, 1, 'Someone')).toEqual(['QA Writer', 'Someone']);
  });
});
