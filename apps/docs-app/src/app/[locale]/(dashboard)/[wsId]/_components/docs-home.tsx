'use client';

import { useQuery } from '@tanstack/react-query';
import { BookText, FilePlus, NotebookPen } from '@tuturuuu/icons';
import { listWorkspaceDocuments } from '@tuturuuu/internal-api/documents';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogTrigger } from '@tuturuuu/ui/dialog';
import {
  getLaunchableApp,
  resolveLaunchableAppUrl,
} from '@tuturuuu/utils/launchable-apps';
import { useSearchParams } from '@tuturuuu/start-bridge/next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { filterDocs, groupDocs, sortDocs } from '../_lib/document-list-view';
import { DOCS_LIST_LIMIT, type DocsListItem, docsKeys } from '../_lib/queries';
import MyDialogContent from './dialog-content';
import { DocsErrorState } from './docs-error-state';
import { DocsImportButton, DocsImportDropZone } from './docs-import';
import { DocsList } from './docs-list';
import { DocsListEmpty, DocsListSkeleton } from './docs-list-states';
import { DocsToolbar } from './docs-toolbar';
import { useDocsListParams } from './use-docs-list-params';
import { useDocumentMeta } from './use-document-meta';

function NewDocumentButton({ wsId }: { wsId: string }) {
  const t = useTranslations('documents');
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button>
          <FilePlus className="size-4" />
          {t('new-document')}
        </Button>
      </DialogTrigger>
      <MyDialogContent wsId={wsId} />
    </Dialog>
  );
}

export function DocsHome({
  wsId,
  routeWsId,
  personal = false,
  initial,
}: {
  wsId: string;
  routeWsId?: string;
  personal?: boolean;
  initial: { search: string; documents: DocsListItem[]; total: number };
}) {
  const t = useTranslations('docs-home');
  const locale = useLocale();
  const workspaceSlug = routeWsId ?? wsId;
  const platformApp = getLaunchableApp('platform');
  const resolvePlatformHref = (subpath: string) =>
    platformApp
      ? resolveLaunchableAppUrl({
          app: platformApp,
          currentOrigin:
            typeof window === 'undefined' ? undefined : window.location.origin,
          path: `/${workspaceSlug}${subpath}`,
        })
      : `/${workspaceSlug}${subpath}`;
  const search = useSearchParams().get('search')?.trim().slice(0, 200) ?? '';
  const { params, update } = useDocsListParams();
  // One clock per render pass keeps every row's relative time consistent.
  const [now] = useState(() => Date.now());
  const { titleOf, metaOf } = useDocumentMeta(now);
  const list = useQuery({
    queryKey: docsKeys.list(wsId, search),
    queryFn: async () => {
      const page = await listWorkspaceDocuments(wsId, {
        search,
        limit: DOCS_LIST_LIMIT,
      });
      return { documents: page.data, total: page.pagination.filteredTotal };
    },
    initialData:
      search === initial.search
        ? { documents: initial.documents, total: initial.total }
        : undefined,
  });
  const documents = list.data?.documents;
  // Filters and sorts only see the most recent page, so say when more exist.
  const truncated =
    documents != null && (list.data?.total ?? 0) > documents.length;
  const groups = useMemo(() => {
    if (!documents) return [];
    const visible = filterDocs(documents, params.filter);
    const sorted = sortDocs(visible, params.sort, titleOf, locale);
    if (sorted.length === 0) return [];
    // Cards read as one gallery; day groups would leave mostly empty rows.
    if (params.view === 'grid') return [{ key: null, docs: sorted }];
    return groupDocs(sorted, params.sort, new Date(now));
  }, [documents, params, titleOf, locale, now]);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto font-semibold text-2xl tracking-tight">
          {t('title')}
        </h1>
        <Button asChild size="sm" variant="outline">
          <a href={resolvePlatformHref('/notes')}>
            <NotebookPen className="size-4" />
            {t('notes')}
          </a>
        </Button>
        {personal && (
          <Button asChild size="sm" variant="outline">
            <a href={resolvePlatformHref('/personal-journal')}>
              <BookText className="size-4" />
              {t('personal_journal')}
            </a>
          </Button>
        )}
        <DocsImportButton wsId={wsId} />
        <NewDocumentButton wsId={wsId} />
      </header>
      <DocsToolbar params={params} onChange={update} />
      <DocsImportDropZone wsId={wsId}>
        {list.isPending ? (
          <DocsListSkeleton view={params.view} />
        ) : list.isError ? (
          <DocsErrorState
            error={list.error}
            retrying={list.isFetching}
            onRetry={() => void list.refetch()}
          />
        ) : groups.length === 0 ? (
          <DocsListEmpty
            search={search}
            searchMatched={(documents?.length ?? 0) > 0}
            filter={params.filter}
            createAction={<NewDocumentButton wsId={wsId} />}
            onShowAll={() => update({ filter: 'all' })}
          />
        ) : (
          <DocsList
            wsId={wsId}
            view={params.view}
            groups={groups}
            metaOf={metaOf}
          />
        )}
        {truncated && !list.isError && (
          <p className="mt-4 text-center text-muted-foreground text-xs">
            {t('showing_recent', { count: documents.length })}
          </p>
        )}
      </DocsImportDropZone>
    </div>
  );
}
