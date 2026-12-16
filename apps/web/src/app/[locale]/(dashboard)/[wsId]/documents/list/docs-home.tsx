'use client';

import { useQuery } from '@tanstack/react-query';
import { filterDocs, groupDocs, sortDocs } from '@tuturuuu/docs-core/list';
import { BookText, FilePlus, NotebookPen } from '@tuturuuu/icons';
import { listWorkspaceDocuments } from '@tuturuuu/internal-api/documents';
import { Button } from '@tuturuuu/ui/button';
import { Dialog, DialogTrigger } from '@tuturuuu/ui/dialog';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import MyDialogContent from '../dialog-content';
import { DocsImportButton, DocsImportDropZone } from '../docs-import';
import { DocsList } from './docs-list';
import {
  DocsErrorState,
  DocsListEmpty,
  DocsListSkeleton,
} from './docs-list-states';
import { DocsToolbar } from './docs-toolbar';
import {
  DOCS_LIST_LIMIT,
  type DocsListItem,
  docsKeys,
  normalizeDocsSearch,
} from './queries';
import { docsFiltersFor, useDocsListParams } from './use-docs-list-params';
import { useDocumentMeta } from './use-document-meta';
import { useListClock } from './use-list-clock';

function NewDocumentButton({
  wsId,
  routeWsId,
}: {
  wsId: string;
  routeWsId: string;
}) {
  const t = useTranslations('documents');
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button>
          <FilePlus className="size-4" />
          {t('new-document')}
        </Button>
      </DialogTrigger>
      <MyDialogContent wsId={wsId} routeWsId={routeWsId} />
    </Dialog>
  );
}

export type DocsHomeProps = {
  /** Workspace id for API calls. */
  wsId: string;
  /** The workspace segment of the current URL, such as `personal`. */
  routeWsId: string;
  personal: boolean;
  /**
   * The server's clock at render time. Relative times and day groups start
   * from it so the client hydrates the same text the server sent.
   */
  now: number;
  /** The server's first page, or null when that read failed. */
  initial: {
    search: string;
    documents: DocsListItem[];
    total: number;
  } | null;
};

export function DocsHome({
  wsId,
  routeWsId,
  personal,
  now: serverNow,
  initial,
}: DocsHomeProps) {
  const t = useTranslations('docs-list');
  const tSidebar = useTranslations('sidebar_tabs');
  const tJournal = useTranslations('personal_journal');
  const locale = useLocale();
  const search = normalizeDocsSearch(useSearchParams().get('search'));
  const { params, update } = useDocsListParams(personal);
  // The provider's zone is the server's, so both sides read the same days.
  const timeZone = useTimeZone();
  // One clock per render pass keeps every row's relative time consistent.
  const now = useListClock(serverNow);
  const { titleOf, metaOf } = useDocumentMeta(now);
  const hrefOf = useCallback(
    (documentId: string) => `/${routeWsId}/documents/${documentId}`,
    [routeWsId]
  );
  const list = useQuery({
    queryKey: docsKeys.list(wsId, search),
    queryFn: async () => {
      const page = await listWorkspaceDocuments(wsId, {
        search,
        limit: DOCS_LIST_LIMIT,
      });
      return { documents: page.data, total: page.pagination.filteredTotal };
    },
    // Edits in the editor do not touch this cache, so returning to the list
    // refetches once the copy is half a minute old.
    staleTime: 30_000,
    initialData:
      initial && search === initial.search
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
    return groupDocs(sorted, params.sort, now, timeZone);
  }, [documents, params, titleOf, locale, now, timeZone]);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto font-extrabold text-2xl tracking-tight">
          {t('title')}
        </h1>
        <Button asChild size="sm" variant="outline">
          <Link href={`/${routeWsId}/notes`}>
            <NotebookPen className="size-4" />
            {tSidebar('notes')}
          </Link>
        </Button>
        {personal && (
          <Button asChild size="sm" variant="outline">
            <Link href={`/${routeWsId}/personal-journal`}>
              <BookText className="size-4" />
              {tJournal('title')}
            </Link>
          </Button>
        )}
        <DocsImportButton wsId={wsId} routeWsId={routeWsId} />
        <NewDocumentButton wsId={wsId} routeWsId={routeWsId} />
      </header>
      <DocsToolbar
        params={params}
        filters={docsFiltersFor(personal)}
        onChange={update}
      />
      <DocsImportDropZone wsId={wsId} routeWsId={routeWsId}>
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
            createAction={
              <NewDocumentButton wsId={wsId} routeWsId={routeWsId} />
            }
            onShowAll={() => update({ filter: 'all' })}
          />
        ) : (
          <DocsList
            wsId={wsId}
            hrefOf={hrefOf}
            view={params.view}
            groups={groups}
            metaOf={metaOf}
            showOwner={!personal}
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
