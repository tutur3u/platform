import { describe, expect, it } from 'vitest';
import { isDocumentPath } from './document-path';

describe('isDocumentPath', () => {
  it.each([
    ['/personal/doc-1', true],
    ['/en/personal/doc-1', true],
    ['/vi/acme/doc-1', true],
    ['/personal', false],
    ['/en/personal', false],
    ['/', false],
    ['', false],
  ])('%s -> %s', (path, expected) => {
    expect(isDocumentPath(path)).toBe(expected);
  });
});
