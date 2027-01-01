import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type {
  SharedTaskEditResponse,
  SharedTaskResponse,
  SharedTaskViewResponse,
} from '@/app/api/v1/shared/tasks/[shareCode]/response';
import messages from '../../../../../../messages/en.json';
import SharedTaskContent from './content';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const baseResponse = {
  task: {
    id: 'task-id',
    name: 'Visible Task',
    description: JSON.stringify({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Visible body' }],
        },
      ],
    }),
    list_id: 'list-id',
    display_number: 7,
    priority: 'normal' as const,
    created_at: '2026-08-01T00:00:00.000Z',
    labels: [
      {
        id: 'attached-label-id',
        name: 'Attached Label',
        color: '#123456',
        created_at: '2026-08-01T00:00:00.000Z',
      },
    ],
    projects: [
      {
        id: 'attached-project-id',
        name: 'Attached Project',
        status: 'active',
      },
    ],
    assignees: [
      {
        id: 'attached-user-id',
        display_name: 'Attached Person',
        avatar_url: 'https://example.com/attached.png',
      },
    ],
  },
  workspace: { id: 'workspace-id', name: 'Visible Workspace' },
  board: { id: 'board-id', name: 'Visible Board' },
  list: { id: 'list-id', name: 'Visible List' },
};

const show = (response: SharedTaskResponse) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <SharedTaskContent response={response} />
    </NextIntlClientProvider>
  );

const editResponse: SharedTaskEditResponse = {
  ...baseResponse,
  isWorkspaceMember: true,
  permission: 'edit',
  boardConfig: { id: 'board-id', ws_id: 'workspace-id' },
  availableLists: [],
  workspaceLabels: [],
  workspaceProjects: [],
  workspaceMembers: [],
};
const text = messages.common.task_sharing;

describe('SharedTaskContent', () => {
  afterEach(cleanup);

  it('keeps edit catalogs impossible in the view response type', () => {
    type ViewCatalogKey = Extract<
      keyof SharedTaskViewResponse,
      | 'availableLists'
      | 'workspaceLabels'
      | 'workspaceProjects'
      | 'workspaceMembers'
    >;
    expectTypeOf<ViewCatalogKey>().toEqualTypeOf<never>();
  });

  it.each<[string, SharedTaskResponse, string | null]>([
    ['someone who may edit', editResponse, text.view_here],
    [
      'a member who may only view',
      { ...baseResponse, isWorkspaceMember: true, permission: 'view' },
      text.view_only_hint,
    ],
    [
      'a recipient who may only view',
      { ...baseResponse, isWorkspaceMember: false, permission: 'view' },
      null,
    ],
  ])('shows the task for reading to %s', (_label, response, hint) => {
    show(response);
    expect(screen.getByText('Visible Task')).toBeTruthy();
    expect(screen.getByText('Visible body')).toBeTruthy();
    expect(screen.getByText(text.view_only)).toBeTruthy();
    for (const line of [text.view_here, text.view_only_hint])
      expect(Boolean(screen.queryByText(line))).toBe(line === hint);
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
