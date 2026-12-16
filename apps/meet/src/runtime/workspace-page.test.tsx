import { MeetSettingsButton } from '@tuturuuu/meet-core/features/meet-settings/settings-button';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { expect, test, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('./workspace-view', () => ({ WorkspaceView: () => null }));
vi.mock('./meeting-view', () => ({ MeetingView: () => null }));
vi.mock('../app/[locale]/[wsId]/meetings/meetings-content', () => ({
  MeetingsContent: () => null,
}));

import WorkspacePage from './workspace-page';
import { WorkspaceView } from './workspace-view';

type Model = Parameters<typeof WorkspacePage>[0]['model'];

function find(node: ReactNode, type: unknown): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap((child) => find(child, type));
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  return [
    ...(node.type === type ? [node] : []),
    ...find(node.props.children, type),
  ];
}
const page = (model: object) =>
  WorkspacePage({
    model: { workspace: { user: { id: 'u' } }, ...model } as unknown as Model,
  });

test('the Meetings page opens settings from beside its title', () => {
  const view = page({
    kind: 'meetings',
    hosting: { canCreate: true },
    paging: {},
  });
  expect(find(view, MeetSettingsButton)).toHaveLength(1);
  const [shell] = find(view, WorkspaceView);
  expect((shell!.props as { meeting?: unknown }).meeting).toBeUndefined();
});

test.each([
  ['active', { id: 'm', host: true, recordings: undefined, ended: false }],
  ['ended', { id: 'm', host: true, recordings: true, ended: true }],
])('an %s meeting’s page names its meeting to settings', (kind, meeting) => {
  const [shell] = find(
    page({
      kind: 'meeting',
      detail: {
        kind,
        isHost: true,
        canReadRecordings: true,
        meeting: { id: 'm' },
      },
    }),
    WorkspaceView
  );
  expect((shell!.props as { meeting?: unknown }).meeting).toEqual(meeting);
});
