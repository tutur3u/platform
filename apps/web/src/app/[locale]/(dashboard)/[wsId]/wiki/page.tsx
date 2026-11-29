import type { Metadata } from 'next';
import { connection } from 'next/server';
import { loadWikiWorkspace } from './_lib/context';
import { WikiHome } from './_components/wiki-home';

export const metadata: Metadata = {
  title: 'Wiki',
  description: 'Spaces, pages and runbooks in your Tuturuuu workspace.',
};

export default async function WikiHomePage({
  params,
}: {
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  const { wsId: ws } = await params;
  const { wsId, viewer } = await loadWikiWorkspace(ws);
  return (
    <WikiHome
      canCreateSpace={viewer.canManageDocuments}
      canStar={viewer.workspaceMember}
      ws={ws}
      wsId={wsId}
    />
  );
}
