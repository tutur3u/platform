import { expect, it } from 'vitest';
import { workspaceAppUrl } from './app-mounts';

const documentLink = {
  app: 'docs-app',
  workspace: 'team',
  locale: 'vi',
  segments: ['a/b'],
  fallbackSegments: ['documents', 'a/b'],
  activeMounts: new Set(['docs-app']),
} as const;

it('uses the registered mount and preserves repeated parameters', () => {
  expect(
    workspaceAppUrl({
      ...documentLink,
      search: new URLSearchParams('x=a%2Fb&x=c'),
      fragment: 'heading',
    })
  ).toBe('https://tuturuuu.com/docs/team/a%2Fb?x=a%2Fb&x=c#heading');
});

it('keeps inactive and self-hosted routes on Web', () => {
  expect(workspaceAppUrl({ ...documentLink, activeMounts: new Set() })).toBe(
    'https://tuturuuu.com/vi/team/documents/a%2Fb'
  );
  expect(
    workspaceAppUrl({ ...documentLink, baseUrl: 'https://example.org/base/' })
  ).toBe('https://example.org/base/vi/team/documents/a%2Fb');
});

it.each(['', '.', '..'])('rejects unsafe path segment %s', (workspace) => {
  expect(() => workspaceAppUrl({ ...documentLink, workspace })).toThrow();
});
