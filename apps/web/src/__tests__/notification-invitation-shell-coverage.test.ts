import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NotificationPopoverTriggerButton } from '@tuturuuu/ui/custom/notification-popover-trigger';
import { Popover } from '@tuturuuu/ui/popover';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../..'
);

function source(path: string) {
  return readFileSync(resolve(repoRoot, path), 'utf8');
}

describe('notification and invitation shell coverage', () => {
  it('passes the authenticated web navbar identity into the bell without a second lookup', () => {
    const navbar = source('apps/web/src/app/[locale]/navbar-actions.tsx');
    const popover = source(
      'apps/web/src/app/[locale]/notification-popover.tsx'
    );

    expect(navbar).toContain(
      '<NotificationPopover userId={authenticatedUser.id} />'
    );
    expect(popover).toContain('userId={userId}');
    expect(popover).not.toContain('getCurrentSupabaseUser');
  });

  it('keeps the shared bell visible on narrow viewports and exposes retry', () => {
    const popover = source(
      'packages/ui/src/components/ui/custom/notification-list.tsx'
    );
    const trigger = source(
      'packages/ui/src/components/ui/custom/notification-popover-trigger.tsx'
    );

    expect(trigger).toContain('className="group relative flex size-10');
    expect(trigger).not.toContain('hidden flex-none transition-all md:flex');
    expect(trigger).toContain('disabled={!isHydrated}');
    expect(popover).toContain('onClick={() => query.refetch()}');
    // The bell's accessible name comes from the shared trigger itself.
    expect(
      renderToString(
        createElement(
          Popover,
          null,
          createElement(NotificationPopoverTriggerButton, {
            notificationsText: 'Notifications',
            unreadCount: 3,
          })
        )
      )
    ).toContain('aria-label="Notifications, 3 unread"');
  });

  it('keeps pending invitation actions in the shared workspace picker', () => {
    const picker = source(
      'packages/ui/src/components/ui/custom/workspace-select-invitations.tsx'
    );
    const invitationCache = source(
      'packages/ui/src/components/ui/custom/workspace-invitation-cache.ts'
    );

    expect(picker).toContain('listWorkspaceInvitations');
    expect(picker).toContain("action: 'accept'");
    expect(picker).toContain("action: 'decline'");
    expect(picker).toContain('workspaceInvitationsQueryKey');
    expect(picker).toContain("from './workspace-invitation-cache'");
    expect(invitationCache).toContain('workspaceInvitationsQueryKey');
    expect(invitationCache).toContain("'workspace-invitations',");
    expect(invitationCache).toContain('...(cacheScope ? [cacheScope] : [])');
    expect(picker).toContain(
      "mutation.mutate({ action: 'accept', invitation })"
    );
    expect(picker).toContain(
      "mutation.mutate({ action: 'decline', invitation })"
    );
  });

  it.each([
    'apps/learn/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/teach/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/nova/src/app/[locale]/(marketing)/navbar-actions.tsx',
    'apps/storefront/src/app/[locale]/storefront-header-actions.tsx',
  ])('renders the shared notification popover in %s', (path) => {
    expect(source(path)).toContain('NotificationPopover');
  });

  it.each([
    'apps/ai/src/app/[locale]/[wsId]/layout.tsx',
    'apps/calendar/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/chat/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/cms/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/contacts/src/app/[locale]/[wsId]/layout.tsx',
    'apps/drive/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/finance/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/forms/src/app/[locale]/[wsId]/layout.tsx',
    'apps/git/src/app/[locale]/-/[wsId]/layout.tsx',
    'apps/admin/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/inventory/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/mail/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/meet/src/app/[locale]/[wsId]/layout.tsx',
    'apps/mind/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/rewise/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/tasks/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
    'apps/track/src/app/[locale]/(dashboard)/[wsId]/layout.tsx',
  ])('supplies a dedicated authenticated notification slot in %s', (path) => {
    const layout = source(path);

    expect(layout).toContain('notificationPopover={');
    expect(layout).toContain('userId={user.id}');
  });

  it('guards static platform workspace APIs from satellite dynamic routes', () => {
    const platformWorkspaceApi = resolve(
      repoRoot,
      'apps/web/src/app/api/workspaces'
    );
    const staticRoutes = readdirSync(platformWorkspaceApi)
      .filter((segment) => !segment.startsWith('['))
      .filter((segment) =>
        existsSync(resolve(platformWorkspaceApi, segment, 'route.ts'))
      )
      .map((segment) => `/api/workspaces/${segment}`);
    const sharedConfig = source(
      'packages/utils/src/web-workspace-api-paths.ts'
    );

    for (const route of staticRoutes) {
      expect(sharedConfig).toContain(`'${route}'`);
    }

    for (const app of readdirSync(resolve(repoRoot, 'apps'))) {
      if (app === 'web') continue;

      const dynamicRoute = resolve(
        repoRoot,
        'apps',
        app,
        'src/app/api/workspaces/[wsId]/route.ts'
      );
      if (!existsSync(dynamicRoute)) continue;

      const nextConfig = `apps/${app}/next.config.ts`;
      if (existsSync(resolve(repoRoot, nextConfig))) {
        expect(source(nextConfig), app).toMatch(
          /beforeFiles:\s*(?:\[[^\]]*?\.\.\.)?createTuturuuuWebWorkspaceApiRewrites\(/u
        );
      } else {
        // Start Workers send reserved paths to Web before matching [wsId].
        // Check both the shared list and its use by the request handler.
        const routes = source(`apps/${app}/src/start-bridge/central-first.ts`);
        expect(routes, app).toContain(
          "export { TUTURUUU_WEB_WORKSPACE_API_RESERVED_PATHS as centralFirst } from '@tuturuuu/utils/web-workspace-api-paths'"
        );
        const worker = source(`apps/${app}/cloudflare/worker.ts`);
        expect(worker, app).toContain(
          "import { centralFirst } from '../src/start-bridge/central-first'"
        );
        expect(worker, app).toMatch(
          /createBridgeHandler[^({]*\(\{[^}]*\bcentralFirst,/u
        );
      }
    }
  });

  it('uses the shared invitation-aware picker in Learn and Teach', () => {
    const learn = source(
      'apps/learn/src/app/[locale]/(dashboard)/[wsId]/structure.tsx'
    );
    const teach = source(
      'apps/teach/src/components/teach-workspace-select.tsx'
    );

    expect(learn).toContain("from '@tuturuuu/ui/custom/workspace-select'");
    expect(learn).toContain('cacheScope={bootstrap.profile.id}');
    expect(teach).toContain("from '@tuturuuu/ui/custom/workspace-select'");
    expect(teach).toContain('cacheScope={cacheScope}');
  });

  it('reuses the resolved Storefront identity instead of repeating session auth', () => {
    const storefront = source(
      'apps/storefront/src/app/[locale]/storefront-header-actions.tsx'
    );

    expect(storefront).toContain('<NotificationPopover userId={user.id} />');
  });
});
