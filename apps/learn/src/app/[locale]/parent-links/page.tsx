import { getSatelliteAppSession } from '@tuturuuu/satellite/auth';
import { NO_INDEX_ROBOTS } from '@tuturuuu/utils/common/metadata';
import type { Metadata } from 'next';
import { ParentPendingLinks } from '@/components/parent-pending-links';
import { redirect } from '@/i18n/navigation';
import { loadParentPendingLinks } from '@/lib/render-parent-links';

export const unstable_instant = false;

export const metadata: Metadata = {
  robots: NO_INDEX_ROBOTS,
};

export default async function ParentLinksPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const appSession = await getSatelliteAppSession('learn');
  if (!appSession) {
    return redirect({ href: '/login?next=/parent-links', locale });
  }

  return (
    <ParentPendingLinks state={await loadParentPendingLinks(appSession.sub)} />
  );
}
