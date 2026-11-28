import { diffWikiLines } from '@tuturuuu/wiki-core/source';
import { describe, expect, it } from 'vitest';
import { groupWikiDiff } from './wiki-diff-view';
import {
  applyWikiEditorCommand,
  insertWikiLink,
  wikiLinkQueryAt,
} from './wiki-editor-commands';
import { reorderWikiSiblings } from './wiki-page-tree';

const at = (value: string, start: number, end = start) => ({
  value,
  start,
  end,
});

describe('applyWikiEditorCommand', () => {
  it('wraps the selection in bold markers and keeps it selected', () => {
    const next = applyWikiEditorCommand(at('make it bold', 8, 12), 'bold');
    expect(next.value).toBe('make it **bold**');
    expect(next.value.slice(next.start, next.end)).toBe('bold');
  });

  it('replaces an existing heading level instead of stacking hashes', () => {
    expect(applyWikiEditorCommand(at('## Title', 3), 'h3').value).toBe(
      '### Title'
    );
  });

  it('turns every selected line into a task', () => {
    expect(applyWikiEditorCommand(at('a\nb', 0, 3), 'task').value).toBe(
      '- [ ] a\n- [ ] b'
    );
  });

  it('inserts blocks on their own paragraph', () => {
    const next = applyWikiEditorCommand(at('Intro', 5), 'callout');
    expect(next.value).toBe('Intro\n\n> [!NOTE]\n> text\n');
    expect(next.value.slice(next.start, next.end)).toBe('text');
  });

  it('selects the URL placeholder of a new link', () => {
    const next = applyWikiEditorCommand(at('docs', 0, 4), 'link');
    expect(next.value).toBe('[docs](https://)');
    expect(next.value.slice(next.start, next.end)).toBe('https://');
  });
});

describe('wikilink insertion', () => {
  it('finds an open [[ query before the caret', () => {
    expect(wikiLinkQueryAt('See [[set', 9)).toEqual({ query: 'set', start: 4 });
    expect(wikiLinkQueryAt('See [[done]] x', 14)).toBeNull();
  });

  it('completes the link and consumes an auto-closed ]]', () => {
    const next = insertWikiLink('See [[set]] now', 4, 9, {
      path: 'guides/setup',
      title: 'Setup | guide',
    });
    expect(next.value).toBe('See [[guides/setup|Setup  guide]] now');
  });
});

describe('reorderWikiSiblings', () => {
  const rows = ['a', 'b', 'c'].map((id, index) => ({
    id,
    path: id,
    title: id,
    position: index,
  }));

  it('renumbers siblings after a move', () => {
    expect(reorderWikiSiblings(rows, 'c', 'a')).toEqual([
      { id: 'c', position: 1000 },
      { id: 'a', position: 2000 },
      { id: 'b', position: 3000 },
    ]);
  });

  it('ignores drops onto the same row', () => {
    expect(reorderWikiSiblings(rows, 'a', 'a')).toBeNull();
  });
});

describe('groupWikiDiff', () => {
  it('collapses long unchanged runs between changes', () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`);
    const after = [...before];
    after[0] = 'changed first';
    after[19] = 'changed last';
    const rows = groupWikiDiff(
      diffWikiLines(before.join('\n'), after.join('\n'))
    );
    const gap = rows.find((row) => row.kind === 'gap');
    expect(gap?.kind === 'gap' && gap.lines.length).toBe(12);
  });
});
