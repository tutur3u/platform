// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { isValidElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({
  hostProps: null as Record<string, unknown> | null,
  links: [] as (NavLink | null)[],
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/satellite/sidebar-context', () => ({
  SidebarProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('@tuturuuu/satellite/user-nav-client', () => ({
  default: () => <div data-testid="user-nav" />,
  SatelliteSettingsDialogHost: (props: Record<string, unknown>) => {
    captured.hostProps = props;
    return <div data-testid="settings-host" />;
  },
}));

vi.mock('@tuturuuu/supabase/next/realtime-log-provider', () => ({
  RealtimeLogProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock('@tuturuuu/ui/hooks/use-workspace-visibility', () => ({
  WorkspaceVisibilityProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock('../app/[locale]/[wsId]/structure', () => ({
  Structure: ({
    children,
    links,
  }: {
    children: ReactNode;
    links: (NavLink | null)[];
  }) => {
    captured.links = links;
    return <div data-testid="structure">{children}</div>;
  },
}));

vi.mock('./notification-popover', () => ({
  default: () => <div data-testid="notifications" />,
}));

vi.mock('./meet-settings-dialog', () => ({
  MeetSettingsDialog: () => <div data-testid="meet-settings-dialog" />,
}));

import { MeetSettingsDialog } from './meet-settings-dialog';
import { WorkspaceView } from './workspace-view';

afterEach(() => {
  cleanup();
  captured.hostProps = null;
  captured.links = [];
});

describe('WorkspaceView', () => {
  it('omits any top-nav settings link and mounts MeetSettingsDialog on the canonical settings host', () => {
    const profile = {
      display_name: 'Phuc',
      email: 'phuc@example.com',
      id: 'user-1',
    } as WorkspaceUser;

    render(
      <WorkspaceView
        canManageVersionBadge={false}
        locale="vi"
        workspace={{
          behavior: 'expanded',
          behaviorUpdatedAt: null,
          canManageMeetSettings: true,
          defaultCollapsed: false,
          kind: 'workspace',
          profile,
          profileRead: true,
          user: { id: 'user-1' },
          workspace: {
            id: 'ws-1',
            joined: true,
            name: 'Meet WS',
            personal: false,
            tier: 'PRO',
          } as never,
          workspaceSlug: 'ws-1',
          wsId: 'ws-1',
        }}
      >
        <div>body</div>
      </WorkspaceView>
    );

    const hrefs = captured.links
      .filter((link): link is NavLink => Boolean(link))
      .map((link) => link.href);
    expect(hrefs).toEqual(['/ws-1/plans', '/ws-1/meetings']);
    expect(hrefs.some((href) => href?.includes('/settings'))).toBe(false);

    const dialog = captured.hostProps?.settingsDialog;
    expect(isValidElement(dialog)).toBe(true);
    if (isValidElement(dialog)) {
      expect(dialog.type).toBe(MeetSettingsDialog);
      expect(dialog.props).toMatchObject({
        accountId: 'user-1',
        canManageMeetSettings: true,
        canManageVersionBadge: false,
        user: profile,
        wsId: 'ws-1',
      });
    }
  });
});
