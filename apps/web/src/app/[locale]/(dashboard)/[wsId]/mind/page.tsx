import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { getMindAppOrigin } from '@/lib/mind-app-url';
import { getWorldsMindUrl } from '@/lib/worlds-app-url';
import { isWorldsConsolidationActive } from '@/lib/worlds-consolidation-flag';

interface PageProps {
  params: Promise<{ wsId: string }>;
}

export default async function MindRedirectPage({ params }: PageProps) {
  await connection();
  const { wsId } = await params;

  if (await isWorldsConsolidationActive(wsId)) {
    redirect(getWorldsMindUrl(wsId));
  }

  redirect(`${getMindAppOrigin()}/${encodeURIComponent(wsId)}`);
}
