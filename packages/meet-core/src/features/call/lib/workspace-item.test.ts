import { describe, expect, it } from 'vitest';
import {
  parseWorkspaceItemRef,
  WORKSPACE_ITEM_APPS,
  WORKSPACE_ITEM_KINDS,
  WORKSPACE_ITEM_PAIRS,
} from './workspace-item';
import { buildWorkspaceItemHref } from './workspace-item-routes';

const wsId = '22222222-3333-4444-8555-666666666666';
const itemId = '44444444-5555-4666-8777-888888888888';
const origins = {
  web: 'https://tuturuuu.com',
  tasks: 'https://tuturuuu.com/tasks',
  calendar: 'https://calendar.tuturuuu.com',
};

const ref = (over: Record<string, unknown> = {}) => ({
  app: 'docs',
  itemKind: 'doc',
  wsId,
  itemId,
  ...over,
});

describe('workspace item allowlist', () => {
  it('allows exactly the six app and kind pairs', () => {
    const allowed = WORKSPACE_ITEM_APPS.flatMap((app) =>
      WORKSPACE_ITEM_KINDS.filter(
        (itemKind) =>
          parseWorkspaceItemRef(
            ref({
              app,
              itemKind,
              itemId: itemKind === 'agenda' ? wsId : itemId,
            })
          ) !== null
      ).map((itemKind) => `${app}/${itemKind}`)
    );
    expect(allowed).toEqual([
      'docs/doc',
      'sheets/sheet',
      'slides/deck',
      'tasks/task',
      'calendar/event',
      'calendar/agenda',
    ]);
    expect(WORKSPACE_ITEM_PAIRS.tasks).toEqual(['task']);
  });

  it.each([
    ['unknown app', ref({ app: 'drive' })],
    ['pair outside the allowlist', ref({ itemKind: 'sheet' })],
    ['task board', ref({ app: 'tasks', itemKind: 'board' })],
    ['malformed item id', ref({ itemId: 'not-a-uuid' })],
    ['malformed workspace id', ref({ wsId: 'personal' })],
    ['url item id', ref({ itemId: `https://evil.example/${itemId}` })],
    ['extra key', { ...ref(), title: 'Q4 plan' }],
    ['href key', { ...ref(), href: 'https://evil.example' }],
    ['missing key', { app: 'docs', itemKind: 'doc', wsId }],
    ['non-string id', ref({ itemId: [itemId] })],
    ['agenda of another id', ref({ app: 'calendar', itemKind: 'agenda' })],
    ['array', [ref()]],
    ['null', null],
  ])('rejects %s', (_label, value) => {
    expect(parseWorkspaceItemRef(value)).toBeNull();
  });

  it('lowercases ids', () => {
    expect(
      parseWorkspaceItemRef(ref({ itemId: itemId.toUpperCase() }))?.itemId
    ).toBe(itemId);
  });
});

describe('buildWorkspaceItemHref', () => {
  it.each([
    ['docs', 'doc', itemId, `https://tuturuuu.com/${wsId}/documents/${itemId}`],
    [
      'sheets',
      'sheet',
      itemId,
      `https://tuturuuu.com/${wsId}/office/sheets/${itemId}`,
    ],
    [
      'slides',
      'deck',
      itemId,
      `https://tuturuuu.com/${wsId}/office/slides/${itemId}`,
    ],
    [
      'tasks',
      'task',
      itemId,
      `https://tuturuuu.com/tasks/${wsId}/tasks/${itemId}`,
    ],
    [
      'calendar',
      'event',
      itemId,
      `https://calendar.tuturuuu.com/${wsId}?eventId=${itemId}`,
    ],
    ['calendar', 'agenda', wsId, `https://calendar.tuturuuu.com/${wsId}`],
  ])('builds %s/%s from the fixed table', (app, itemKind, id, expected) => {
    expect(
      buildWorkspaceItemHref({ app, itemKind, wsId, itemId: id }, origins)
    ).toBe(expected);
  });

  it('uses the personal slug for a personal workspace', () => {
    expect(
      buildWorkspaceItemHref(
        { app: 'tasks', itemKind: 'task', wsId, itemId, personal: true },
        origins
      )
    ).toBe(`https://tuturuuu.com/tasks/personal/tasks/${itemId}`);
  });

  it('follows the tasks subdomain when the mount is off', () => {
    expect(
      buildWorkspaceItemHref(
        { app: 'tasks', itemKind: 'task', wsId, itemId },
        { ...origins, tasks: 'https://tasks.tuturuuu.com/' }
      )
    ).toBe(`https://tasks.tuturuuu.com/${wsId}/tasks/${itemId}`);
  });

  it.each([
    ['unknown app', { app: 'drive', itemKind: 'doc', wsId, itemId }],
    ['task board', { app: 'tasks', itemKind: 'board', wsId, itemId }],
    ['bad pair', { app: 'docs', itemKind: 'deck', wsId, itemId }],
    ['bad id', { app: 'docs', itemKind: 'doc', wsId, itemId: '../admin' }],
    [
      'url id',
      { app: 'docs', itemKind: 'doc', wsId, itemId: '//evil.example' },
    ],
  ])('returns null for %s', (_label, input) => {
    expect(buildWorkspaceItemHref(input, origins)).toBeNull();
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,hi',
    'https://user:pass@tuturuuu.com',
    'https://tuturuuu.com/?next=https://evil.example',
    'not a url',
  ])('refuses the unsafe origin %s', (web) => {
    expect(
      buildWorkspaceItemHref(
        { app: 'docs', itemKind: 'doc', wsId, itemId },
        { ...origins, web }
      )
    ).toBeNull();
  });
});
