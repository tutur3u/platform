import { describe, expect, it } from 'vitest';
import {
  parseWikiLocation,
  parseWikiRoute,
  wikiHref,
  wikiMarkdownExportHref,
} from './routes';

describe('parseWikiRoute', () => {
  it('reads a nested page path', () => {
    expect(parseWikiRoute(['guides', 'setup'])).toEqual({
      kind: 'page',
      path: 'guides/setup',
      view: 'read',
    });
  });

  it('maps reserved trailing segments to page views', () => {
    expect(parseWikiRoute(['guides', '_edit'])).toEqual({
      kind: 'page',
      path: 'guides',
      view: 'edit',
    });
    expect(parseWikiRoute(['a', 'b', '_history'])).toMatchObject({
      path: 'a/b',
      view: 'history',
    });
    expect(parseWikiRoute(['_new'])).toEqual({ kind: 'new' });
  });

  it('rejects paths that are not canonical page paths', () => {
    expect(parseWikiRoute(['_edit'])).toEqual({ kind: 'invalid' });
    expect(parseWikiRoute(['Guides'])).toEqual({ kind: 'invalid' });
    expect(parseWikiRoute(['..', 'secret'])).toEqual({ kind: 'invalid' });
    expect(parseWikiRoute(['%E0%A4%A'])).toEqual({ kind: 'invalid' });
    expect(parseWikiRoute(['a', '_new'])).toEqual({ kind: 'invalid' });
  });
});

describe('parseWikiLocation', () => {
  it('extracts space and nested active path from mounted and app-relative URLs', () => {
    expect(
      parseWikiLocation('/wiki/ws-1/handbook/guides/setup', 'ws-1')
    ).toEqual({
      spaceSlug: 'handbook',
      activePath: 'guides/setup',
    });
    expect(parseWikiLocation('/en/ws-1/handbook/guides/setup', 'ws-1')).toEqual(
      {
        spaceSlug: 'handbook',
        activePath: 'guides/setup',
      }
    );
    expect(parseWikiLocation('/ws-1/handbook/guides/_edit', 'ws-1')).toEqual({
      spaceSlug: 'handbook',
      activePath: 'guides',
    });
    expect(parseWikiLocation('/ws-1/handbook/guides/_history', 'ws-1')).toEqual(
      {
        spaceSlug: 'handbook',
        activePath: 'guides',
      }
    );
  });

  it('keeps spaceSlug on space home and _new routes without activePath', () => {
    expect(parseWikiLocation('/ws-1/handbook', 'ws-1')).toEqual({
      spaceSlug: 'handbook',
    });
    expect(
      parseWikiLocation('/wiki/ws-1/handbook/_new?parent=guides', 'ws-1')
    ).toEqual({
      spaceSlug: 'handbook',
    });
  });

  it('returns empty for wiki home, site routes, or mismatched workspaces', () => {
    expect(parseWikiLocation('/ws-1', 'ws-1')).toEqual({});
    expect(parseWikiLocation('/ws-1/-/site', 'ws-1')).toEqual({});
    expect(parseWikiLocation('/ws-2/handbook/intro', 'ws-1')).toEqual({});
  });
});

describe('wikiHref', () => {
  const href = wikiHref('ws-1');

  it('builds reader, editor and history URLs', () => {
    expect(href.page('handbook', 'guides/setup')).toBe(
      '/ws-1/handbook/guides/setup'
    );
    expect(href.edit('handbook', 'guides')).toBe('/ws-1/handbook/guides/_edit');
    expect(href.history('handbook', 'guides')).toBe(
      '/ws-1/handbook/guides/_history'
    );
    expect(href.create('handbook', 'guides')).toBe(
      '/ws-1/handbook/_new?parent=guides'
    );
  });

  it('points Markdown export at the page API', () => {
    expect(wikiMarkdownExportHref('ws-1', 'handbook', 'a/b')).toBe(
      '/api/v1/workspaces/ws-1/wiki/spaces/handbook/page?path=a%2Fb&format=md'
    );
  });
});
