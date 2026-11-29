import {
  MAX_WIKI_ASSET_BYTES,
  MAX_WIKI_IMPORT_BYTES,
  MAX_WIKI_PAGE_PUT_BYTES,
} from '@tuturuuu/wiki-core/source/schemas';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { MAX_OFFICE_CONTENT_REQUEST_BYTES } from './office/limits';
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
    expect(
      webProxyPayloadLimit(
        new NextRequest(`${space}/assets`, { method: 'POST' })
      )
    ).toBe(MAX_WIKI_ASSET_BYTES);
  });

  it.each([
    ['POST', '/pages'],
    ['PUT', '/import'],
    ['POST', '/page/comments'],
    ['POST', '/import/extra'],
    ['PUT', '/assets'],
    ['POST', '/assets/extra'],
  ])('keeps the default body limit for %s %s', (method, path) => {
    expect(
      webProxyPayloadLimit(new NextRequest(`${space}${path}`, { method }))
    ).toBeUndefined();
  });
});

const officeItems =
  'https://example.test/api/v1/workspaces/internal/office/items';
const officeContent = '/f2000000-0000-4000-8000-000000000011/content';

describe('Office proxy payload limits', () => {
  it.each([
    ['POST', ''],
    ['PUT', officeContent],
  ])('allows bounded content on %s %s', (method, path) => {
    expect(
      webProxyPayloadLimit(new NextRequest(officeItems + path, { method }))
    ).toBe(MAX_OFFICE_CONTENT_REQUEST_BYTES);
  });

  it.each([
    ['PUT', ''],
    ['POST', officeContent],
    ['PUT', officeContent + '/extra'],
    ['PUT', '/not-an-id/content'],
  ])('keeps the default for %s %s', (method, path) => {
    expect(
      webProxyPayloadLimit(new NextRequest(officeItems + path, { method }))
    ).toBeUndefined();
  });
});
