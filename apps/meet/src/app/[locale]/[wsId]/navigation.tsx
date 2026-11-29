import { Calendar, Settings, Video } from '@tuturuuu/icons';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { getTranslations } from 'next-intl/server';

export type { NavLink } from '@tuturuuu/ui/custom/navigation';

export async function getNavigationLinks({
  workspaceSlug,
  canManageMeetSettings = false,
}: {
  workspaceSlug: string;
  /** Meet defaults are a workspace settings permission. */
  canManageMeetSettings?: boolean;
}): Promise<(NavLink | null)[]> {
  const t = await getTranslations();
  const baseHref = `/${workspaceSlug}`;

  return [
    {
      title: t('sidebar_tabs.plans'),
      href: `${baseHref}/plans`,
      icon: <Calendar className="h-4 w-4" />,
    },
    {
      title: t('sidebar_tabs.meetings'),
      href: `${baseHref}/meetings`,
      icon: <Video className="h-4 w-4" />,
    },
    canManageMeetSettings
      ? {
          title: t('sidebar_tabs.settings'),
          href: `${baseHref}/settings`,
          icon: <Settings className="h-4 w-4" />,
        }
      : null,
  ];
}
