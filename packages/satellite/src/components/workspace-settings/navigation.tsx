import { Building, CreditCard, Users } from '@tuturuuu/icons';
import type { SettingsNavGroup } from '@tuturuuu/ui/custom/settings-dialog-shell';

export type WorkspaceSettingsTranslator = (key: string) => string;

export interface WorkspaceSettingsNavOptions {
  /**
   * A personal workspace is owner-only: it never offers members, roles or
   * invitations, so the Members tab is left out.
   */
  personal?: boolean;
}

const OWNER_ONLY_HIDDEN_TABS = new Set(['workspace_members']);

/** Whether `tab` is a workspace tab this workspace may show. */
export function isWorkspaceSettingsTab(
  tab: string,
  { personal = false }: WorkspaceSettingsNavOptions = {}
) {
  if (!tab.startsWith('workspace_')) return false;
  return !(personal && OWNER_ONLY_HIDDEN_TABS.has(tab));
}

export function createWorkspaceSettingsNavGroup(
  t: WorkspaceSettingsTranslator,
  options: WorkspaceSettingsNavOptions = {}
): SettingsNavGroup {
  const group: SettingsNavGroup = {
    label: t('satellite-workspace-settings.title'),
    items: [
      {
        description: t('satellite-workspace-settings.general_description'),
        icon: Building,
        keywords: ['Workspace', 'General', 'Identity', 'Avatar'],
        label: t('satellite-workspace-settings.general'),
        name: 'workspace_general',
      },
      {
        description: t('satellite-workspace-settings.members_description'),
        icon: Users,
        keywords: ['Members', 'People', 'Roles', 'Invites', 'Links'],
        label: t('satellite-workspace-settings.members'),
        name: 'workspace_members',
      },
      {
        description: t('satellite-workspace-settings.billing_description'),
        icon: CreditCard,
        keywords: ['Billing', 'Plan', 'Subscription', 'Seats'],
        label: t('satellite-workspace-settings.billing'),
        name: 'workspace_billing',
      },
    ],
  };

  return {
    ...group,
    items: group.items.filter((item) =>
      isWorkspaceSettingsTab(item.name, options)
    ),
  };
}
