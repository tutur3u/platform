import { BookOpen } from '@tuturuuu/icons';
import { Empty } from '@tuturuuu/ui/empty';
import type { Metadata } from '@tuturuuu/start-bridge/next';
import { connection } from '@tuturuuu/start-bridge/next/server';
import { getTranslations } from 'next-intl/server';
import { hasWikiSite } from './-/site/_lib/site-context';
import { WikiHome } from './_components/wiki-home';
import { loadWikiWorkspaceOrNotEnabled } from './_lib/context';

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
  const result = await loadWikiWorkspaceOrNotEnabled(ws);
  if (result.status === 'not_enabled') {
    const t = await getTranslations('wiki.home');
    return (
      <div className="mx-auto flex min-h-[60vh] w-full max-w-lg flex-col justify-center px-4 py-12">
        <Empty
          icon={BookOpen}
          title={t('not_enabled_title')}
          description={t('not_enabled_description')}
          headingLevel={2}
        />
      </div>
    );
  }
  return (
    <WikiHome
      canCreate={result.canCreate}
      hasSite={await hasWikiSite(result.wsId)}
      ws={ws}
      wsId={result.wsId}
    />
  );
}
