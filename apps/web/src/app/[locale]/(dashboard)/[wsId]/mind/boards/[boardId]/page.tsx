import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { getWorldsMindUrl } from '@/lib/worlds-app-url';
import { isWorldsConsolidationActive } from '@/lib/worlds-consolidation-flag';
import { MindRecovery } from '../../mind-recovery';

interface PageProps {
  params: Promise<{ wsId: string; boardId: string }>;
}

export default async function MindBoardPage({ params }: PageProps) {
  await connection();
  const { wsId, boardId } = await params;

  if (await isWorldsConsolidationActive(wsId)) {
    redirect(getWorldsMindUrl(wsId, boardId));
  }

  return <MindRecovery wsId={wsId} boardId={boardId} />;
}
