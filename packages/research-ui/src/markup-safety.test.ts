import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC_ROOT = import.meta.dirname;
const SOURCE_FILE = /\.(?:ts|tsx|js|jsx|mts|cts)$/u;
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/u;

const FORBIDDEN_HTML_SINKS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  { name: 'dangerouslySetInnerHTML', pattern: /dangerouslySetInnerHTML/u },
  { name: 'innerHTML', pattern: /\binnerHTML\b/u },
  { name: 'outerHTML', pattern: /\bouterHTML\b/u },
  { name: 'insertAdjacentHTML', pattern: /\binsertAdjacentHTML\b/u },
  { name: 'document.write', pattern: /\bdocument\s*\.\s*write(?:ln)?\b/u },
  {
    name: 'createContextualFragment',
    pattern: /\bcreateContextualFragment\b/u,
  },
  { name: 'DOMParser', pattern: /\bDOMParser\b/u },
  { name: 'iframe srcDoc', pattern: /\bsrcDoc\b/iu },
];

function listProductionSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return listProductionSources(path);
    return SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name)
      ? [path]
      : [];
  });
}

describe('research-ui markup safety', () => {
  const sources = listProductionSources(SRC_ROOT);
  const rel = (path: string) => relative(SRC_ROOT, path);

  it('scans every production widget while excluding test helpers', () => {
    const scanned = new Set(sources.map(rel));
    for (const expected of [
      'ask-box.tsx',
      'evidence-list.tsx',
      'path-map.tsx',
      'review-card.tsx',
      'review-fix-form.tsx',
      'safe-link.tsx',
      'source-snippet.tsx',
    ]) {
      expect(scanned.has(expected), expected).toBe(true);
    }
    expect(scanned.has('shortcuts.test.ts')).toBe(false);
  });

  it('keeps raw HTML sinks out of every production source file', () => {
    const violations = sources.flatMap((path) => {
      const content = readFileSync(path, 'utf8');
      return FORBIDDEN_HTML_SINKS.filter(({ pattern }) =>
        pattern.test(content)
      ).map(({ name }) => `${rel(path)}: ${name}`);
    });
    expect(violations).toEqual([]);
  });
});
