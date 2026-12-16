import { FileText } from '@tuturuuu/icons';
import type { NavLink } from '@tuturuuu/ui/custom/navigation';
import { getTranslations } from 'next-intl/server';

export async function getNavigationLinks({
  personalOrWsId,
  wsId,
}: {
  personalOrWsId: string;
  /** Canonical workspace id; in-app links may address the workspace by it. */
  wsId: string;
}): Promise<(NavLink | null)[]> {
  const t = await getTranslations('docs-app');

  return [
    {
      title: t('sidebar_docs'),
      href: `/${personalOrWsId}`,
      aliases: personalOrWsId === wsId ? undefined : [`/${wsId}`],
      icon: <FileText className="h-4 w-4" />,
      matchExact: false,
    },
  ];
}
