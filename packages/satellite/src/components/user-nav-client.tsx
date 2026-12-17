'use client';

import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { SatelliteUserMenu } from '@tuturuuu/ui/custom/satellite-user-menu';
import { SatelliteUserMenuItems } from '@tuturuuu/ui/custom/satellite-user-menu-items';
import { Dialog } from '@tuturuuu/ui/dialog';
import { DropdownMenuSeparator } from '@tuturuuu/ui/dropdown-menu';
import {
  SETTINGS_DIALOG_CLOSE_INTENT_EVENT,
  SETTINGS_DIALOG_OPEN_INTENT_EVENT,
  SHARED_SETTINGS_TAB_IDS,
} from '@tuturuuu/ui/hooks/settings-dialog-url';
import {
  SettingsDialogFocusContext,
  useSettingsDialogFocusReturn,
} from '@tuturuuu/ui/hooks/use-settings-dialog-focus-return';
import { useSettingsDialogShortcut } from '@tuturuuu/ui/hooks/use-settings-dialog-shortcut';
import { useSettingsDialogUrlState } from '@tuturuuu/ui/hooks/use-settings-dialog-url-state';
import { ReportProblemDialog } from '@tuturuuu/ui/report-problem-dialog';
import { usePlatform } from '@tuturuuu/utils/hooks/use-platform';
import { getPublicProfileUrl } from '@tuturuuu/utils/public-profile-url';
import { createLogoutConfirmationUrl } from '@tuturuuu/utils/logout-target';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  cloneElement,
  isValidElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { SidebarContext } from '../context/sidebar-context';
import {
  type SatelliteAccountSettingsTab,
  SatelliteDefaultSettingsDialog,
  type SatelliteSidebarSettingsTab,
} from './account-settings/default-settings-dialog';
import { SatelliteAccountSwitcherMenu } from './account-switcher-menu';
import { AppGuideOverlay } from './app-guide-overlay';
import { LanguageWrapper } from './language-wrapper';
import { claimSettingsDialogIntent } from './settings-dialog-intent';
import { shouldOwnSettingsDialog } from './settings-dialog-ownership';
import { SystemLanguageWrapper } from './system-language-wrapper';
import { ThemeDropdownItems } from './theme-dropdown-items';
import { resolveUserNavSecondaryLabel } from './user-nav-metadata';
import { useWorkspaceSelector } from './workspace-selector-context';
import { announceSessionEnding } from '@tuturuuu/utils/session-events';

interface SettingsDialogProps {
  user: WorkspaceUser | null;
  /** Optional settings dialog component. Receives wsId and user as props. */
  settingsDialog?: ReactNode;
  /** Sidebar tab for apps using the shared settings dialog. */
  sidebarSettingsTab?: SatelliteSidebarSettingsTab;
  /** Verified server-side eligibility for app-owned settings. */
  canManageVersionBadge?: boolean;
}

interface UserNavClientProps extends SettingsDialogProps {
  locale: string | undefined;
  hideMetadata?: boolean;
  /** The app name used in the logout redirect URL (e.g., "Rewise", "Tasks") */
  appName?: string;
  /** The URL of the central Tuturuuu web app */
  ttrUrl?: string;
  /** Let an app-level host own settings URL state, shortcuts, and rendering. */
  externalSettingsHost?: boolean;
  /**
   * Replaces the signed-in user's name, email and avatar on the trigger and
   * menu header, e.g. with the identity an app is currently acting as.
   */
  identity?: {
    avatarUrl?: string | null;
    email?: string | null;
    name: string;
  };
  /** App content shown at the top of the menu, before the shared items. */
  menuHeader?: ReactNode;
  /** Extra classes for the menu panel. */
  menuClassName?: string;
}

const defaultCentralUrl =
  process.env.NODE_ENV === 'production'
    ? 'https://tuturuuu.com'
    : `http://localhost:${process.env.CENTRAL_PORT || 7803}`;

/**
 * Counts how many times the dialog has opened, so each opening starts from its
 * requested tab while navigation inside one opening keeps the same tree.
 */
function useDialogSession(open: boolean) {
  const [session, setSession] = useState({ id: 0, open });
  if (session.open !== open)
    setSession({ id: open ? session.id + 1 : session.id, open });
  return session.id;
}

export function SatelliteSettingsDialogHost({
  accountSettingsTab,
  canManageVersionBadge,
  centralUrl = defaultCentralUrl,
  settingsDialog,
  sidebarSettingsTab,
  user,
}: SettingsDialogProps & {
  accountSettingsTab?: SatelliteAccountSettingsTab;
  centralUrl?: string;
}) {
  const { closeSettings, open, openSettings, tab } =
    useSettingsDialogUrlState();
  const session = useDialogSession(open);
  const signedIn = Boolean(user);
  const { rememberFocus, restoreFocus } = useSettingsDialogFocusReturn(open);
  const openFromCurrentControl = useCallback(
    (nextTab: string | null, origin?: HTMLElement) => {
      rememberFocus(origin);
      openSettings(nextTab);
    },
    [openSettings, rememberFocus]
  );
  const openDefaultSettings = useCallback(() => {
    openFromCurrentControl(null);
  }, [openFromCurrentControl]);
  useSettingsDialogShortcut({
    enabled: signedIn,
    onOpen: openDefaultSettings,
  });

  useEffect(() => {
    if (!signedIn) return;

    const handleSettingsIntent = (event: Event) => {
      if (!claimSettingsDialogIntent(event)) return;

      const detail = (
        event as CustomEvent<{
          settingsTab?: string;
          returnFocus?: HTMLElement;
        }>
      ).detail;
      openFromCurrentControl(detail?.settingsTab ?? null, detail?.returnFocus);
    };

    window.addEventListener(
      SETTINGS_DIALOG_OPEN_INTENT_EVENT,
      handleSettingsIntent
    );
    return () =>
      window.removeEventListener(
        SETTINGS_DIALOG_OPEN_INTENT_EVENT,
        handleSettingsIntent
      );
  }, [openFromCurrentControl, signedIn]);

  if (!user) return null;

  const content = settingsDialog ?? (
    <SatelliteDefaultSettingsDialog
      accountTab={accountSettingsTab}
      canManageVersionBadge={canManageVersionBadge}
      centralUrl={centralUrl}
      sidebarTab={sidebarSettingsTab}
      user={user}
    />
  );

  return (
    <SettingsDialogFocusContext value={restoreFocus}>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeSettings();
        }}
      >
        {/* Keyed per open session, never per tab: a tab change writes the URL
            and must swap only the panel. Remounting here would recreate the
            overlay and replay its fade-in on every navigation. The shell reads
            later tab changes from the URL itself. */}
        {isValidElement(content)
          ? cloneElement(content, {
              defaultTab: tab ?? undefined,
              key: session,
            } as Record<string, unknown>)
          : content}
      </Dialog>
    </SettingsDialogFocusContext>
  );
}

export default function UserNavClient({
  user,
  locale,
  hideMetadata = false,
  ttrUrl,
  settingsDialog,
  sidebarSettingsTab,
  canManageVersionBadge,
  externalSettingsHost = false,
  identity,
  menuHeader,
  menuClassName,
}: UserNavClientProps) {
  const t = useTranslations();
  const router = useRouter();

  const sidebar = useContext(SidebarContext);
  const workspaceSelector = useWorkspaceSelector();
  const [reportOpen, setReportOpen] = useState(false);
  const { modKey } = usePlatform();
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const { closeSettings, openSettings: openSettingsTab } =
    useSettingsDialogUrlState();
  const ownsSettingsDialog = shouldOwnSettingsDialog(externalSettingsHost);

  const openSettings = useCallback(
    (settingsTab?: string) => {
      const unhandled = window.dispatchEvent(
        new CustomEvent(SETTINGS_DIALOG_OPEN_INTENT_EVENT, {
          cancelable: true,
          detail: {
            returnFocus: menuTrigger.current ?? undefined,
            settingsTab,
          },
        })
      );
      if (unhandled) openSettingsTab(settingsTab ?? null);
    },
    [openSettingsTab]
  );

  useEffect(() => {
    const openFeedback = () => setReportOpen(true);

    window.addEventListener(SETTINGS_DIALOG_CLOSE_INTENT_EVENT, closeSettings);
    window.addEventListener(
      'tuturuuu:report-problem-open-intent',
      openFeedback
    );
    return () => {
      window.removeEventListener(
        SETTINGS_DIALOG_CLOSE_INTENT_EVENT,
        closeSettings
      );
      window.removeEventListener(
        'tuturuuu:report-problem-open-intent',
        openFeedback
      );
    };
  }, [closeSettings]);

  const centralUrl = ttrUrl ?? defaultCentralUrl;
  const publicProfileUrl = getPublicProfileUrl(user?.handle, centralUrl);
  const secondaryLabel = resolveUserNavSecondaryLabel({
    email: identity ? identity.email : user?.email,
    workspaceName: workspaceSelector?.workspace.name,
    workspacePersonal: workspaceSelector?.workspace.personal ?? undefined,
    workspaceSelectorVisible: workspaceSelector?.visible ?? true,
  });

  const handleLogout = () => {
    announceSessionEnding();
    router.push(
      createLogoutConfirmationUrl({
        centralUrl,
        appOrigin: window.location.origin,
        locale,
      })
    );
  };

  return (
    <>
      <ReportProblemDialog
        open={reportOpen}
        onOpenChange={setReportOpen}
        showTrigger={false}
      />
      <AppGuideOverlay />

      {ownsSettingsDialog && (
        <SatelliteSettingsDialogHost
          canManageVersionBadge={canManageVersionBadge}
          centralUrl={centralUrl}
          settingsDialog={settingsDialog}
          sidebarSettingsTab={sidebarSettingsTab}
          user={user}
        />
      )}

      <SatelliteUserMenu
        name={
          identity?.name ||
          user?.display_name ||
          user?.handle ||
          t('common.unnamed')
        }
        email={identity ? identity.email : user?.email}
        avatarUrl={identity ? identity.avatarUrl : user?.avatar_url}
        contentClassName={menuClassName}
        secondaryLabel={secondaryLabel}
        hideMetadata={hideMetadata}
        triggerRef={menuTrigger}
        online={Boolean(user)}
      >
        {menuHeader}
        <SatelliteUserMenuItems
          t={t}
          sidebar={sidebar}
          signedIn={Boolean(user)}
          settings={
            user
              ? {
                  label: t('common.settings'),
                  onOpen: () => openSettings(),
                  shortcut: `${modKey},`,
                }
              : undefined
          }
          publicProfile={
            publicProfileUrl
              ? {
                  href: publicProfileUrl,
                  label: t('common.public_profile'),
                  onOpen: () =>
                    openSettings(SHARED_SETTINGS_TAB_IDS.publicProfile),
                }
              : undefined
          }
          workspaceSelect={workspaceSelector?.renderWorkspaceSelect?.({
            isCollapsed: false,
            standalone: true,
          })}
          languageItems={
            <>
              <LanguageWrapper
                locale="en"
                label="English"
                currentLocale={locale}
              />
              <LanguageWrapper
                locale="vi"
                label="Tiếng Việt"
                currentLocale={locale}
              />
              <DropdownMenuSeparator />
              <SystemLanguageWrapper currentLocale={locale} />
            </>
          }
          themeItems={<ThemeDropdownItems />}
          accountItems={
            <SatelliteAccountSwitcherMenu
              centralUrl={centralUrl}
              workspaceId={workspaceSelector?.workspace.id}
            />
          }
          onReport={() => setReportOpen(true)}
          onLogout={handleLogout}
        />
      </SatelliteUserMenu>
    </>
  );
}

// Re-export the wsId for consumers that need it
export type { UserNavClientProps };
