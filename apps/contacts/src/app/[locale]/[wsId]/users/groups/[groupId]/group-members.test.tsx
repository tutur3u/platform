// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api';
import { toast } from '@tuturuuu/ui/sonner';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import viMessages from '../../../../../../../messages/vi.json';
import type { GroupMember } from './group-member-card';
import GroupMembers from './group-members';
import { memberRefusalKey } from './member-refusal';

vi.mock('next-intl', () => ({
  useFormatter: () => ({ dateTime: () => 'Dec 1, 2026' }),
  useTranslations: () => (key: string) => key,
}));

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

const api = vi.hoisted(() => ({ add: vi.fn(), remove: vi.fn() }));
vi.mock('@tuturuuu/internal-api', async (original) => ({
  ...(await original<typeof import('@tuturuuu/internal-api')>()),
  removeWorkspaceUserGroupMember: api.remove,
}));
vi.mock('@tuturuuu/internal-api/user-groups', async (original) => ({
  ...(await original<typeof import('@tuturuuu/internal-api/user-groups')>()),
  upsertWorkspaceUserGroupMembers: api.add,
}));
vi.mock('@tuturuuu/internal-api/users', async (original) => ({
  ...(await original<typeof import('@tuturuuu/internal-api/users')>()),
  listWorkspaceBasicUsers: async () => ({
    data: [{ id: 'new-1', full_name: 'New Manager' }],
  }),
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));

vi.mock('@tuturuuu/users-ui/hooks/use-user-status-labels', () => ({
  useUserStatusLabels: () => ({
    archived: 'Archived',
    archived_until: 'Archived until',
  }),
}));

vi.mock('@tuturuuu/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuCheckboxItem: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuItem: ({
    children,
    disabled,
    onClick,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onClick?: (event: unknown) => void;
  }) => (
    <button type="button" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
}));

vi.mock('@tuturuuu/ui/hover-card', () => ({
  HoverCard: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  HoverCardTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  HoverCardContent: () => null,
}));

const ADD_MANAGERS = 'ws-user-group-details.add_managers';
const PERMISSION_REQUIRED =
  'ws-user-group-details.managers_permission_required';

const student: GroupMember = {
  id: 'student-1',
  full_name: 'Student One',
  display_name: 'Student One',
  role: 'STUDENT',
};

const teacher: GroupMember = {
  id: 'teacher-1',
  full_name: 'Teacher One',
  display_name: 'Teacher One',
  role: 'TEACHER',
};

function renderGroupMembers(canManageMembers: boolean) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <GroupMembers
        wsId="ws-1"
        groupId="group-1"
        pageSize={10}
        canViewPersonalInfo={false}
        canViewPublicInfo
        canManageMembers={canManageMembers}
        initialData={{ items: [student, teacher] }}
      />
    </QueryClientProvider>
  );
}

describe('GroupMembers permission gating', () => {
  it('lets people who may change members change managers too', () => {
    renderGroupMembers(true);

    expect(
      screen.getByRole('button', { name: 'ws-user-group-details.add_members' })
    ).toBeEnabled();
    expect(screen.getByRole('button', { name: ADD_MANAGERS })).toBeEnabled();
    expect(
      screen.getAllByRole('button', { name: 'common.remove' })
    ).toHaveLength(2);
    expect(screen.queryByText(PERMISSION_REQUIRED)).not.toBeInTheDocument();
  });

  it('hides every change from other people and says which permission helps', () => {
    renderGroupMembers(false);

    expect(
      screen.queryByRole('button', {
        name: 'ws-user-group-details.add_members',
      })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: ADD_MANAGERS })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'common.remove' })
    ).not.toBeInTheDocument();
    expect(screen.getAllByText(PERMISSION_REQUIRED)).toHaveLength(1);
  });
});

describe('a refused change of managers', () => {
  const refused = new InternalApiError(
    'Server text',
    403,
    'GROUP_MANAGER_PROTECTED'
  );
  const text = 'ws-user-group-details.refused_protected_manager';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('says why a manager was not removed', async () => {
    api.remove.mockRejectedValue(refused);
    renderGroupMembers(true);
    fireEvent.click(
      screen.getAllByRole('button', { name: 'common.remove' })[1]!
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'common.remove' })
    );
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text));
    expect(api.remove).toHaveBeenCalledWith('ws-1', 'group-1', 'teacher-1');
  });

  it('says why a manager was not added', async () => {
    api.add.mockRejectedValue(refused);
    renderGroupMembers(true);
    fireEvent.click(screen.getByRole('button', { name: ADD_MANAGERS }));
    fireEvent.click(await screen.findByText('New Manager'));
    fireEvent.click(screen.getByRole('button', { name: 'common.submit' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text));
    expect(api.add).toHaveBeenCalledWith('ws-1', 'group-1', {
      memberIds: ['new-1'],
      role: 'TEACHER',
    });
  });

  it.each([
    'COURSE_MANAGEMENT_REQUIRED',
    'GROUP_MANAGER_CREDIT_REQUIRES_PAYROLL',
    'GROUP_MANAGER_PROTECTED',
    'GROUP_MANAGER_SCOPE_EXCEEDS_ACTOR',
    'GROUP_MANAGER_SCOPE_REQUIRED',
    'GROUP_MEMBER_CHANGE_REFUSED',
    'GROUP_MEMBER_WORKSPACE_MISMATCH',
    'GROUP_UNAVAILABLE',
    'GROUP_UPDATE_PERMISSION_REQUIRED',
  ])('has a text in both languages for %s', (code) => {
    const key = memberRefusalKey(new InternalApiError('', 403, code));
    const name = key?.replace('ws-user-group-details.', '') ?? '';
    expect(en['ws-user-group-details']).toHaveProperty(name);
    expect(viMessages['ws-user-group-details']).toHaveProperty(name);
  });

  it('leaves other errors as they are', () => {
    expect(memberRefusalKey(new Error('offline'))).toBeNull();
    expect(memberRefusalKey(new InternalApiError('', 500))).toBeNull();
    expect(
      memberRefusalKey(new InternalApiError('', 403, 'toString'))
    ).toBeNull();
  });
});
