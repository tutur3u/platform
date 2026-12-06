import { describe, expect, it } from 'vitest';
import {
  importedDocumentName,
  isMarkdownFile,
  markdownFileName,
} from './file-name';
import { safeDocumentUrl } from './url';

describe('markdownFileName', () => {
  it('replaces path and reserved characters', () => {
    expect(markdownFileName('Q3: plan/notes?')).toBe('Q3- plan-notes.md');
    expect(markdownFileName('  ..  ')).toBe('document.md');
    expect(markdownFileName(null)).toBe('document.md');
  });

  it('trims long interior and edge separator runs in linear time', () => {
    const start = performance.now();
    expect(
      markdownFileName(`${'\t'.repeat(80_000)}report${'.- '.repeat(10_000)}`)
    ).toBe('report.md');
    expect(markdownFileName(`a${'.- '.repeat(50_000)}b`)).toBe(
      `a${'.- '.repeat(40)}`.slice(0, 120).trim() + '.md'
    );
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('handles repeated-unit edge and separator fuzz at N=40 without backtracking', () => {
    const N = 40;
    const units = [' .-', '\t..', ' - ', '--.', '\u00a0.-', 'a. ', '.-x'];
    const separators = [' ', '\t', '.-', '--', ' . '];
    const start = performance.now();
    for (const unit of units) {
      for (const sep of separators) {
        const repeatedPrefix = (unit + sep).repeat(N);
        const repeatedSuffix = (sep + unit).repeat(N);
        const out = markdownFileName(`${repeatedPrefix}title${repeatedSuffix}`);
        expect(out.endsWith('.md')).toBe(true);
        expect(out.length).toBeLessThanOrEqual(123);
        expect(out.startsWith('.') || out.startsWith('-')).toBe(false);
      }
    }
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('importedDocumentName', () => {
  it('prefers the heading, then the file stem, then the fallback', () => {
    expect(importedDocumentName('a.md', 'Heading', 'Untitled')).toBe('Heading');
    expect(importedDocumentName('Notes.markdown', null, 'Untitled')).toBe(
      'Notes'
    );
    expect(importedDocumentName('.md', null, 'Untitled')).toBe('Untitled');
  });
});

describe('isMarkdownFile', () => {
  it('accepts Markdown and text files only', () => {
    expect(isMarkdownFile({ name: 'a.md', type: '' })).toBe(true);
    expect(isMarkdownFile({ name: 'a.MD', type: 'text/markdown' })).toBe(true);
    expect(isMarkdownFile({ name: 'a.txt', type: 'text/plain' })).toBe(true);
    expect(isMarkdownFile({ name: 'a.html', type: 'text/html' })).toBe(false);
    expect(isMarkdownFile({ name: 'a.md', type: 'text/html' })).toBe(false);
    expect(isMarkdownFile({ name: 'a.png', type: 'image/png' })).toBe(false);
  });
});

describe('safeDocumentUrl', () => {
  it('allows web, mail, same-origin and fragment links', () => {
    expect(safeDocumentUrl('https://a.test', 'link')).toBe('https://a.test');
    expect(safeDocumentUrl('mailto:a@b.test', 'link')).toBe('mailto:a@b.test');
    expect(safeDocumentUrl('/x/y', 'image')).toBe('/x/y');
    expect(safeDocumentUrl('#top', 'link')).toBe('#top');
  });

  it('rejects script, data, protocol-relative and obfuscated schemes', () => {
    for (const url of [
      'javascript:alert(1)',
      ' JaVa\tScRipt:alert(1)',
      'data:text/html,x',
      '//evil.test',
      '/\\evil.test',
      'vbscript:x',
    ]) {
      expect(safeDocumentUrl(url, 'link')).toBeNull();
    }
    expect(safeDocumentUrl('mailto:a@b.test', 'image')).toBeNull();
    expect(safeDocumentUrl('#x', 'image')).toBeNull();
    expect(safeDocumentUrl(42, 'link')).toBeNull();
  });
});
