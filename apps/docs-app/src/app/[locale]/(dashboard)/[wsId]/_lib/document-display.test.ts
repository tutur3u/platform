import { describe, expect, it } from 'vitest';
import {
  documentPreview,
  documentSource,
  documentTitle,
  firstHeading,
} from './document-display';

const doc = (...blocks: unknown[]) => ({ type: 'doc', content: blocks });
const heading = (text: string, level = 1) => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text }],
});
const paragraph = (...texts: string[]) => ({
  type: 'paragraph',
  content: texts.map((text) => ({ type: 'text', text })),
});

describe('documentSource', () => {
  it('reads the source Web returns, never the name', () => {
    expect(documentSource({ source: 'meeting' })).toBe('meeting');
    expect(documentSource({ source: null })).toBe('doc');
    expect(documentSource({})).toBe('doc');
  });
});

describe('documentTitle', () => {
  const at = '2026-12-01T09:30:00.000Z';
  const meeting = 'meeting' as const;

  it('keeps a chosen name, including a named meeting', () => {
    expect(
      documentTitle({
        name: 'Roadmap',
        content: doc(heading('X')),
        created_at: at,
      })
    ).toEqual({ kind: 'named', text: 'Roadmap' });
    expect(
      documentTitle({
        name: 'Design review',
        content: doc(),
        created_at: at,
        source: meeting,
      })
    ).toEqual({ kind: 'named', text: 'Design review' });
  });

  it('keeps an ordinary doc a person called "Untitled meeting"', () => {
    expect(
      documentTitle({
        name: 'Untitled meeting',
        content: doc(),
        created_at: at,
      })
    ).toEqual({ kind: 'named', text: 'Untitled meeting' });
  });

  it('names a default meeting doc after its first heading', () => {
    expect(
      documentTitle({
        name: 'Untitled meeting',
        content: doc(paragraph(''), heading('  Weekly   sync ', 2)),
        created_at: at,
        source: meeting,
      })
    ).toEqual({ kind: 'heading', text: 'Weekly sync' });
  });

  it('falls back to the meeting time, then to untitled', () => {
    for (const name of [
      'Untitled meeting',
      ' Untitled meeting ',
      'Cuộc họp chưa đặt tên'.normalize('NFD'),
      null,
    ]) {
      expect(
        documentTitle({ name, content: doc(), created_at: at, source: meeting })
      ).toEqual({ kind: 'meeting', at });
    }
    expect(
      documentTitle({ name: null, content: null, created_at: at })
    ).toEqual({ kind: 'untitled' });
    expect(
      documentTitle({
        name: ' ',
        content: doc(heading('Draft')),
        created_at: at,
      })
    ).toEqual({ kind: 'heading', text: 'Draft' });
  });
});

describe('documentPreview', () => {
  it('skips the title heading and joins body text on one line', () => {
    expect(
      documentPreview(
        doc(heading('Title'), paragraph('First', ' line.'), paragraph('Second'))
      )
    ).toBe('First line. Second');
  });

  it('cuts long text at a word boundary with an ellipsis', () => {
    const preview = documentPreview(
      doc(paragraph('alpha beta gamma delta epsilon zeta')),
      20
    );
    expect(preview).toBe('alpha beta gamma…');
  });

  it('tolerates empty and malformed content', () => {
    expect(documentPreview(null)).toBe('');
    expect(documentPreview('text')).toBe('');
    expect(documentPreview({ content: [null, 3] })).toBe('');
    expect(firstHeading({ content: 'x' })).toBeNull();
  });
});
