import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { getHiveAppOrigin } from '@/lib/hive-app-url';
import { getWorldsLabsUrl } from '@/lib/worlds-app-url';
import { isWorldsConsolidationActive } from '@/lib/worlds-consolidation-flag';

interface PageProps {
  params: Promise<{ wsId: string }>;
}

export default async function HiveRedirectPage({ params }: PageProps) {
  await connection();
  const { wsId } = await params;

  if (await isWorldsConsolidationActive(wsId)) {
    redirect(getWorldsLabsUrl());
  }

  redirect(getHiveAppOrigin());
}
