import { BugPlay, Gauge, Globe, Link2 } from '@tuturuuu/icons';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { getTranslations } from 'next-intl/server';
import type React from 'react';
import { Navigation, type NavLink } from '@/components/navigation';
import {
  getAppWorkspacePermissions,
  getWorkspaceCurrentUser,
} from '@/lib/workspace';

interface LayoutProps {
  params: Promise<{
    wsId: string;
  }>;
  children: React.ReactNode;
}

export default async function Layout({ children, params }: LayoutProps) {
  await connection();

  const t = await getTranslations('ws-crawlers');
  const { wsId } = await params;

  const permissions = await getAppWorkspacePermissions(wsId);
  if (!permissions) notFound();
  const { withoutPermission } = permissions;

  if (withoutPermission('ai_lab')) redirect(`/${wsId}`);

  const user = await getWorkspaceCurrentUser();

  const navLinks: NavLink[] = [
    {
      title: t('crawled'),
      href: `/${wsId}/crawlers`,
      matchExact: true,
      icon: <Gauge className="h-4 w-4" />,
    },
    {
      title: t('uncrawled'),
      href: `/${wsId}/crawlers/uncrawled`,
      matchExact: true,
      icon: <BugPlay className="h-4 w-4" />,
    },
    {
      title: t('domains'),
      href: `/${wsId}/crawlers/domains`,
      matchExact: true,
      icon: <Globe className="h-4 w-4" />,
    },
    {
      title: t('connections'),
      href: `/${wsId}/crawlers/connections`,
      matchExact: true,
      icon: <Link2 className="h-4 w-4" />,
    },
  ];

  return (
    <div className="space-y-8">
      <Navigation currentWsId={wsId} currentUser={user} navLinks={navLinks} />
      {children}
    </div>
  );
}
