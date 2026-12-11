// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { GroupMember } from './group-member-card';
import GroupMembers from './group-members';

vi.mock('next-intl', () => ({
  useFormatter: () => ({ dateTime: () => 'Dec 1, 2026' }),
  useTranslations: () => (key: string) => key,
}));

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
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

const ADD_MANAGERS = /ws-user-group-details\.add_managers/;
const MANAGE_COURSES_REQUIRED = 'ws-user-group-details.manage_courses_required';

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

function renderGroupMembers(props: {
  canManageMembers: boolean;
  canManageManagers: boolean;
}) {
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
        canManageMembers={props.canManageMembers}
        canManageManagers={props.canManageManagers}
        initialData={{ items: [student, teacher] }}
      />
    </QueryClientProvider>
  );
}

describe('GroupMembers permission gating', () => {
  it('enables student add/remove while disabling manager add/remove for update_user_groups on ordinary Contacts groups', () => {
    renderGroupMembers({
      canManageMembers: true,
      canManageManagers: false,
    });

    expect(
      screen.getByRole('button', { name: 'ws-user-group-details.add_members' })
    ).toBeEnabled();
    expect(screen.getByRole('button', { name: ADD_MANAGERS })).toBeDisabled();

    // Only the STUDENT card exposes a remove button; the TEACHER card does not.
    const removeButtons = screen.getAllByRole('button', {
      name: 'common.remove',
    });
    expect(removeButtons).toHaveLength(1);

    // The disabled menu item and the member list both say why.
    expect(
      screen.getByRole('button', { name: ADD_MANAGERS })
    ).toHaveTextContent(MANAGE_COURSES_REQUIRED);
    expect(screen.getAllByText(MANAGE_COURSES_REQUIRED)).toHaveLength(2);
  });

  it('enables both student and manager add/remove for manage_courses holders', () => {
    renderGroupMembers({
      canManageMembers: true,
      canManageManagers: true,
    });

    expect(
      screen.getByRole('button', { name: 'ws-user-group-details.add_members' })
    ).toBeEnabled();
    expect(screen.getByRole('button', { name: ADD_MANAGERS })).toBeEnabled();
    expect(
      screen.getAllByRole('button', { name: 'common.remove' })
    ).toHaveLength(2);
    expect(screen.queryByText(MANAGE_COURSES_REQUIRED)).not.toBeInTheDocument();
  });

  it('hides manage actions and remove controls on published or LMS course groups without manage_courses', () => {
    renderGroupMembers({
      canManageMembers: false,
      canManageManagers: false,
    });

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
    // The hidden manager remove control is explained once in the list.
    expect(screen.getAllByText(MANAGE_COURSES_REQUIRED)).toHaveLength(1);
  });
});
