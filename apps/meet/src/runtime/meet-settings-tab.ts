import {
  buildSettingsDialogHref,
  sanitizeSettingsTabId,
} from '@tuturuuu/ui/hooks/settings-dialog-url';

export const MEET_DEFAULTS_SETTINGS_TAB = 'meet_defaults';

/**
 * Resolves a workspace settings bookmark (`/{wsId}/settings`) into a meetings
 * URL that opens the canonical settings dialog. Managers land on Meeting
 * defaults unless another tab was requested; non-managers open the dialog on
 * its default tab without carrying the restricted `meet_defaults` tab id.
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
  const sanitized = sanitizeSettingsTabId(requestedTab);
  const allowedTab =
    sanitized === MEET_DEFAULTS_SETTINGS_TAB && !canManageMeetSettings
      ? null
      : sanitized;
  const targetTab =
    allowedTab ?? (canManageMeetSettings ? MEET_DEFAULTS_SETTINGS_TAB : null);
  const prefix = locale === 'vi' ? '/vi' : '';
  return buildSettingsDialogHref(
    `${prefix}/${workspaceSlug}/meetings`,
    targetTab
  );
}
