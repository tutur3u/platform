import { MEET_DEFAULTS_SETTINGS_TAB } from '@tuturuuu/meet-core/features/meet-settings/pages';
import {
  buildSettingsDialogHref,
  sanitizeSettingsTabId,
} from '@tuturuuu/ui/hooks/settings-dialog-url';

/**
 * Resolves a workspace settings bookmark (`/{wsId}/settings`) into a meetings
 * URL that opens the canonical settings dialog. Managers land on the
 * defaults for new meetings and other members on the dialog's default page,
 * unless the bookmark names a page.
 */
export function resolveMeetSettingsRedirectHref({
  locale,
  workspaceSlug,
  canManageMeetSettings,
  requestedTab,
}: {
  locale: string;
  workspaceSlug: string;
  canManageMeetSettings: boolean;
  requestedTab?: string | null;
}) {
  const targetTab =
    sanitizeSettingsTabId(requestedTab) ??
    (canManageMeetSettings ? MEET_DEFAULTS_SETTINGS_TAB : null);
  const prefix = locale === 'vi' ? '/vi' : '';
  return buildSettingsDialogHref(
    `${prefix}/${workspaceSlug}/meetings`,
    targetTab
  );
}
