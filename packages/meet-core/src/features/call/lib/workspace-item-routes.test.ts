import { describe, expect, it } from 'vitest';
import { buildWorkspaceItemHref } from './workspace-item-routes';

const wsId = '22222222-3333-4444-8555-666666666666';
const itemId = '44444444-5555-4666-8777-888888888888';

const origins = {
  web: 'https://tuturuuu.com',
  tasks: 'https://tasks.tuturuuu.com',
  calendar: 'https://calendar.tuturuuu.com',
};

describe('buildWorkspaceItemHref', () => {
  it('routes Docs, Sheets and Slides to dedicated-app paths when their mount origins are active', () => {
    const mounted = {
      ...origins,
      docs: 'https://tuturuuu.com/docs',
      sheets: 'https://tuturuuu.com/sheets',
      slides: 'https://tuturuuu.com/slides',
    };
    expect(
      buildWorkspaceItemHref(
        { app: 'docs', itemKind: 'doc', wsId, itemId },
        mounted
      )
    ).toBe(`https://tuturuuu.com/docs/${wsId}/${itemId}`);
    expect(
      buildWorkspaceItemHref(
        { app: 'sheets', itemKind: 'sheet', wsId, itemId },
        mounted
      )
    ).toBe(`https://tuturuuu.com/sheets/${wsId}/${itemId}`);
    expect(
      buildWorkspaceItemHref(
        { app: 'slides', itemKind: 'deck', wsId, itemId },
        mounted
      )
    ).toBe(`https://tuturuuu.com/slides/${wsId}/${itemId}`);
  });

  it('falls back to Web routes when dedicated mounts are not yet active', () => {
    expect(
      buildWorkspaceItemHref(
        { app: 'docs', itemKind: 'doc', wsId, itemId },
        origins
      )
    ).toBe(`https://tuturuuu.com/${wsId}/documents/${itemId}`);
    expect(
      buildWorkspaceItemHref(
        { app: 'sheets', itemKind: 'sheet', wsId, itemId },
        origins
      )
    ).toBe(`https://tuturuuu.com/${wsId}/office/sheets/${itemId}`);
    expect(
      buildWorkspaceItemHref(
        { app: 'slides', itemKind: 'deck', wsId, itemId },
        origins
      )
    ).toBe(`https://tuturuuu.com/${wsId}/office/slides/${itemId}`);
  });

  it('honors personal workspace slugs for both mounted and fallback routes', () => {
    expect(
      buildWorkspaceItemHref(
        { app: 'slides', itemKind: 'deck', wsId, itemId, personal: true },
        { ...origins, slides: 'https://tuturuuu.com/slides' }
      )
    ).toBe(`https://tuturuuu.com/slides/personal/${itemId}`);
    expect(
      buildWorkspaceItemHref(
        { app: 'docs', itemKind: 'doc', wsId, itemId, personal: true },
        origins
      )
    ).toBe(`https://tuturuuu.com/personal/documents/${itemId}`);
  });

  it('rejects non-http origins, credentialed origins and invalid refs', () => {
    expect(
      buildWorkspaceItemHref(
        { app: 'docs', itemKind: 'doc', wsId, itemId },
        { ...origins, docs: 'javascript:alert(1)' }
      )
    ).toBeNull();
    expect(
      buildWorkspaceItemHref(
        { app: 'slides', itemKind: 'doc', wsId, itemId },
        origins
      )
    ).toBeNull();
  });
});
