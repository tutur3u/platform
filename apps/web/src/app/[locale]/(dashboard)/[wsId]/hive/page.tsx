import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { getWorldsLabsUrl } from '@/lib/worlds-app-url';
import { isWorldsConsolidationActive } from '@/lib/worlds-consolidation-flag';
import { getTranslations } from 'next-intl/server';

interface PageProps {
  params: Promise<{ wsId: string }>;
}

export default async function HivePage({ params }: PageProps) {
  await connection();
  const { wsId } = await params;

  if (await isWorldsConsolidationActive(wsId)) {
    redirect(getWorldsLabsUrl());
  }

  const t = await getTranslations('mind.recovery');
  return (
    <p className="p-6 text-center text-muted-foreground">
      {t('hiveUnavailable')}
    </p>
  );
}
