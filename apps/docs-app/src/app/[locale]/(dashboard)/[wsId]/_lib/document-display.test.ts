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
  it('reads Meet stored default names as meeting docs in either locale', () => {
    expect(documentSource('Untitled meeting')).toBe('meeting');
    expect(documentSource('  Untitled meeting ')).toBe('meeting');
    expect(documentSource('Cuộc họp chưa đặt tên')).toBe('meeting');
    // Decomposed diacritics still match after NFC normalization.
    expect(documentSource('Cuộc họp chưa đặt tên'.normalize('NFD'))).toBe(
      'meeting'
    );
  });

  it('treats chosen names and blanks as ordinary docs', () => {
    expect(documentSource('Untitled meeting notes')).toBe('doc');
    expect(documentSource('')).toBe('doc');
    expect(documentSource(null)).toBe('doc');
  });
});

describe('documentTitle', () => {
  const at = '2026-12-01T09:30:00.000Z';

  it('keeps a chosen name', () => {
    expect(
      documentTitle({
        name: 'Roadmap',
        content: doc(heading('X')),
        created_at: at,
      })
    ).toEqual({ kind: 'named', text: 'Roadmap' });
  });

  it('names a default meeting doc after its first heading', () => {
    expect(
      documentTitle({
        name: 'Untitled meeting',
        content: doc(paragraph(''), heading('  Weekly   sync ', 2)),
        created_at: at,
      })
    ).toEqual({ kind: 'heading', text: 'Weekly sync' });
  });

  it('falls back to the meeting time, then to untitled', () => {
    expect(
      documentTitle({
        name: 'Untitled meeting',
        content: doc(),
        created_at: at,
      })
    ).toEqual({ kind: 'meeting', at });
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
