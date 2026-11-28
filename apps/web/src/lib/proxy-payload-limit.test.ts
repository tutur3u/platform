import {
  MAX_WIKI_IMPORT_BYTES,
  MAX_WIKI_PAGE_PUT_BYTES,
} from '@tuturuuu/wiki-core/source/schemas';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { webProxyPayloadLimit } from './proxy-payload-limit';

const space =
  'https://example.test/api/v1/workspaces/internal/wiki/spaces/guide';

describe('Wiki proxy payload limits', () => {
  it('allows full page puts and bounded import requests', () => {
    expect(
      webProxyPayloadLimit(new NextRequest(`${space}/pages`, { method: 'PUT' }))
    ).toBe(MAX_WIKI_PAGE_PUT_BYTES);
    expect(
      webProxyPayloadLimit(
        new NextRequest(`${space}/import`, { method: 'POST' })
      )
    ).toBe(MAX_WIKI_IMPORT_BYTES);
  });

  it.each([
    ['POST', '/pages'],
    ['PUT', '/import'],
    ['POST', '/page/comments'],
    ['POST', '/import/extra'],
  ])('keeps the default body limit for %s %s', (method, path) => {
    expect(
      webProxyPayloadLimit(new NextRequest(`${space}${path}`, { method }))
    ).toBeUndefined();
  });
});
