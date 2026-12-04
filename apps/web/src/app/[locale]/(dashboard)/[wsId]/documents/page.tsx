import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import { getFeatureFlag } from '@tuturuuu/utils/feature-flags/core';
import { getPermissions } from '@tuturuuu/utils/workspace-helper';
import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import WorkspaceWrapper from '@/components/workspace-wrapper';
import { listWorkspaceDocumentsForViewer } from '@/lib/documents/list';
import { DocsHome } from './list/docs-home';
import {
  DOCS_LIST_LIMIT,
  type DocsListItem,
  normalizeDocsSearch,
} from './list/queries';

export const metadata: Metadata = {
  title: 'Docs',
  description:
    'Write, import and share Markdown docs in your Tuturuuu workspace.',
};

interface Props {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<{ search?: string | string[] }>;
}

export default async function DocumentsPage({ params, searchParams }: Props) {
  await connection();
  const routeWsId = (await params).wsId;
  const rawSearch = (await searchParams).search;
  const search = normalizeDocsSearch(
    Array.isArray(rawSearch) ? rawSearch[0] : rawSearch
  );

  return (
    <WorkspaceWrapper params={params}>
      {async ({ wsId, isPersonal }) => {
        const permissions = await getPermissions({ wsId });
        if (!permissions) notFound();
        if (permissions.withoutPermission('manage_documents'))
          redirect(`/${wsId}`);

        const supabase = await createClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) notFound();

        const [sbAdmin, hierarchyEnabled] = await Promise.all([
          createAdminClient(),
          getFeatureFlag(wsId, 'ENABLE_DOCUMENT_HIERARCHY'),
        ]);
        // A failed first read renders the list's own error and retry state.
        const page = await listWorkspaceDocumentsForViewer(
          sbAdmin,
          { wsId, userId: user.id, supabase, appSession: false },
          hierarchyEnabled,
          { search, limit: DOCS_LIST_LIMIT, offset: 0 }
        );

        return (
          <DocsHome
            wsId={wsId}
            routeWsId={routeWsId}
            personal={isPersonal}
            // The list hydrates from this clock and the provider's time zone,
            // so relative times and day groups match the server's HTML.
            now={Date.now()}
            initial={
              page
                ? {
                    search,
                    // Rows carry the stored TipTap JSON the summary type names.
                    documents: page.data as DocsListItem[],
                    total: page.pagination.filteredTotal,
                  }
                : null
            }
          />
        );
      }}
    </WorkspaceWrapper>
  );
}
