import type { Metadata } from '@tuturuuu/start-bridge/next';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { buildSiteOverview } from '@/lib/site/site-model';
import { SiteDesk } from './_components/site-desk';
import { loadWikiSite } from './_lib/site-context';

export const metadata: Metadata = {
  title: 'Website',
  description: 'Pages, navigation and media of your workspace website.',
};

export default async function WikiSitePage({
  params,
}: {
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  const { wsId: ws } = await params;
  const { wsId, studio } = await loadWikiSite(ws);
  return (
    <SiteDesk initialSite={buildSiteOverview(studio)} ws={ws} wsId={wsId} />
  );
}
