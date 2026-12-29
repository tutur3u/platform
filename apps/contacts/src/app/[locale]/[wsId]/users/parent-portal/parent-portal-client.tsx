'use client';

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { CONTACTS_EDUCATION_EXTRAS } from '@/lib/education-extras';
import {
  isFamilyUnavailableError,
  isGuardianLimitError,
  isNotFoundError,
  isOwnFamilyError,
  isPortalDisabledError,
  isPublicationUnavailable,
  isStalePreviewError,
  listParentPortalFamilies,
  type ParentPortalItemKind,
  type ParentPortalPreviewItem,
  previewParentPortalFamily,
  publishParentPortalItems,
  revokeParentPortal,
} from './api';
import {
  isSelectable,
  PUBLISH_BATCH_LIMIT,
  selectableItems,
  selectionBlock,
  toggleSelection,
} from './selection';
import { FamilyRow } from './family-row';
import { useInvoicePreviews, useReportPreviews } from './item-previews';
import { LoadingRows } from './loading-rows';
import { Pager } from './pager';
import { PreviewItem } from './preview-item';

const ITEM_KINDS: ParentPortalItemKind[] = [
  'report',
  'attempt',
  'metric',
  'invoice',
];

const MAX_TRANSIENT_RETRIES = 3;

function shouldRetryQuery(failureCount: number, error: unknown) {
  return (
    !isNotFoundError(error) &&
    !isPortalDisabledError(error) &&
    failureCount < MAX_TRANSIENT_RETRIES
  );
}

// A refreshed preview must never silently approve a different version.
function selectionKey(item: ParentPortalPreviewItem) {
  return [item.kind, item.source_id, item.digest].join('/');
}

export function ParentPortalClient({ wsId }: { wsId: string }) {
  const t = useTranslations('parent-portal');
  const [familyId, setFamilyId] = useState<string | null>(null);
  const [childName, setChildName] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const families = useQuery({
    queryKey: ['parent-portal', wsId, 'families', search, offset],
    queryFn: () => listParentPortalFamilies(wsId, { offset, search }),
    placeholderData: keepPreviousData,
    retry: shouldRetryQuery,
  });
  const rows = families.data?.families;
  const familiesStale = families.isPlaceholderData;

  // A page that no longer exists (rows were removed) falls back to the first.
  useEffect(() => {
    if (!families.isPlaceholderData && rows?.length === 0 && offset > 0) {
      setOffset(0);
    }
  }, [families.isPlaceholderData, rows, offset]);

  if (families.isPending) {
    return <LoadingRows />;
  }
  if (families.isError) {
    return (
      <p className="text-destructive text-sm">
        {isPortalDisabledError(families.error)
          ? t('portal_disabled')
          : t('unavailable')}
      </p>
    );
  }
  if (
    !familiesStale &&
    families.data.page.total === 0 &&
    !search &&
    offset === 0
  ) {
    return <p className="text-muted-foreground text-sm">{t('no_families')}</p>;
  }
  const familiesOutOfRange = families.data.families.length === 0 && offset > 0;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div className="space-y-3">
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(searchInput.trim());
            setOffset(0);
          }}
          role="search"
        >
          <Input
            aria-label={t('search_label')}
            maxLength={100}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder={t('search_placeholder')}
            value={searchInput}
          />
          <Button size="sm" type="submit" variant="outline">
            {t('search')}
          </Button>
        </form>
        {families.data.families.length === 0 ? (
          familiesOutOfRange || familiesStale ? (
            <LoadingRows />
          ) : (
            <p className="text-muted-foreground text-sm">
              {t('no_search_results')}
            </p>
          )
        ) : (
          <ul
            aria-busy={familiesStale || undefined}
            aria-label={t('families')}
            className={familiesStale ? 'space-y-2 opacity-60' : 'space-y-2'}
          >
            {families.data.families.map((family) => (
              <FamilyRow
                disabled={familiesStale}
                family={family}
                key={family.link_id}
                onOpen={(id) => {
                  setFamilyId(id);
                  setChildName(family.child_name ?? t('unnamed_child'));
                }}
                selected={family.verification_id === familyId}
                wsId={wsId}
              />
            ))}
          </ul>
        )}
        <Pager
          disabled={familiesStale || familiesOutOfRange}
          onOffset={setOffset}
          page={families.data.page}
        />
      </div>
      {familyId ? (
        <FamilyPreview
          childName={childName}
          key={familyId}
          onRevoked={(id) =>
            setFamilyId((current) => (current === id ? null : current))
          }
          verificationId={familyId}
          wsId={wsId}
        />
      ) : (
        <p className="text-muted-foreground text-sm">{t('pick_family')}</p>
      )}
    </div>
  );
}

function FamilyPreview({
  childName,
  onRevoked,
  verificationId,
  wsId,
}: {
  childName: string;
  onRevoked: (verificationId: string) => void;
  verificationId: string;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [kind, setKind] = useState<ParentPortalItemKind | undefined>();
  const [offset, setOffset] = useState(0);
  const queryKey = [
    'parent-portal',
    wsId,
    'preview',
    verificationId,
    kind ?? 'all',
    offset,
  ];
  const preview = useQuery({
    queryKey,
    queryFn: () =>
      previewParentPortalFamily(wsId, verificationId, { kind, offset }),
    placeholderData: keepPreviousData,
    retry: shouldRetryQuery,
  });
  // A ticked report or invoice always shows what it will share.
  const shown = (
    !CONTACTS_EDUCATION_EXTRAS || preview.isPlaceholderData
      ? []
      : (preview.data?.items ?? [])
  ).filter(
    (item) => selected.has(selectionKey(item)) || opened.has(item.source_id)
  );
  const records = useReportPreviews(wsId, verificationId, shown);
  const invoices = useInvoicePreviews(wsId, verificationId, shown);
  const closeRevokedFamily = () => {
    onRevoked(verificationId);
    queryClient.removeQueries({
      queryKey: ['parent-portal', wsId, 'preview', verificationId],
    });
    queryClient.removeQueries({
      queryKey: ['parent-portal', wsId, 'families'],
      type: 'inactive',
    });
    return queryClient.invalidateQueries({
      queryKey: ['parent-portal', wsId, 'families'],
    });
  };
  const refresh = () => {
    queryClient.removeQueries({
      queryKey: ['parent-portal', wsId],
      type: 'inactive',
    });
    return queryClient.invalidateQueries({
      queryKey: ['parent-portal', wsId],
    });
  };
  // Ticks belong to the page they were made on; moving away drops them.
  const move = (next: { kind?: ParentPortalItemKind; offset: number }) => {
    if (next.kind === kind && next.offset === offset) return;
    setSelected(new Set());
    setKind(next.kind);
    setOffset(next.offset);
  };
  const empty = preview.data?.items.length === 0;
  const familyMissing = preview.isError && isNotFoundError(preview.error);

  useEffect(() => {
    if (!preview.isPlaceholderData && empty && offset > 0) {
      setSelected(new Set());
      setOffset(0);
    }
  }, [empty, offset, preview.isPlaceholderData]);

  useEffect(() => {
    if (!familyMissing) return;
    setSelected(new Set());
    setConfirmRevoke(false);
    queryClient.removeQueries({
      queryKey: ['parent-portal', wsId, 'families'],
      type: 'inactive',
    });
    void queryClient.invalidateQueries({
      queryKey: ['parent-portal', wsId, 'families'],
    });
  }, [familyMissing, queryClient, wsId]);

  const publish = useMutation({
    mutationFn: (items: ParentPortalPreviewItem[]) =>
      publishParentPortalItems(
        wsId,
        verificationId,
        items.map((item) => {
          const report = records.get(item.source_id);
          const invoice = invoices.get(item.source_id);
          return {
            ...item,
            recordsDigest:
              report?.status === 'ready'
                ? (report.preview.digest ?? undefined)
                : undefined,
            detailsDigest:
              invoice?.status === 'ready' ? invoice.preview.digest : undefined,
          };
        })
      ),
    onSuccess: async (count) => {
      setSelected(new Set());
      await refresh();
      toast.success(t('published', { count }));
    },
    onError: async (error) => {
      setSelected(new Set());
      await refresh();
      if (isPublicationUnavailable(error)) {
        toast.error(t('publication_unavailable'));
        return;
      }
      toast.error(
        isStalePreviewError(error)
          ? t('preview_stale')
          : isGuardianLimitError(error)
            ? t('guardian_limit')
            : isFamilyUnavailableError(error)
              ? t('family_unavailable')
              : isNotFoundError(error)
                ? t('item_not_found')
                : isOwnFamilyError(error)
                  ? t('own_family')
                  : t('action_failed')
      );
    },
  });
  const revoke = useMutation({
    mutationFn: (releaseId?: string) =>
      revokeParentPortal(wsId, verificationId, releaseId),
    onSuccess: async (_, releaseId) => {
      if (!releaseId) {
        toast.success(t('family_revoked'));
        await closeRevokedFamily();
        return;
      }
      await refresh();
      toast.success(t('withdrawn'));
    },
    onError: async (error, releaseId) => {
      if (isNotFoundError(error)) {
        if (!releaseId) {
          toast.error(t('family_not_found'));
          await closeRevokedFamily();
          return;
        }
        setConfirmRevoke(false);
        setSelected(new Set());
        await refresh();
        toast.error(t('item_not_found'));
        return;
      }
      toast.error(t('action_failed'));
    },
  });

  if (preview.isPending) {
    return <LoadingRows />;
  }
  if (preview.isError) {
    if (familyMissing) {
      return (
        <section className="space-y-3" role="status">
          <p className="text-muted-foreground text-sm">
            {t('family_not_found')}
          </p>
          <Button
            onClick={() => {
              void closeRevokedFamily();
            }}
            size="sm"
            variant="outline"
          >
            {t('refresh_families')}
          </Button>
        </section>
      );
    }
    return (
      <p className="text-destructive text-sm">
        {isPortalDisabledError(preview.error)
          ? t('portal_disabled')
          : t('unavailable')}
      </p>
    );
  }

  const {
    canComment,
    canViewAttendance,
    canViewInvoices,
    canViewPosts,
    canViewReports,
    canViewScores,
    items,
    page,
    usage,
  } = preview.data;
  const previewStale = preview.isPlaceholderData;
  const previewMutating = publish.isPending || revoke.isPending;
  const previewBusy = previewStale || preview.isRefetching || previewMutating;
  const previewOutOfRange = items.length === 0 && offset > 0;
  const selectable = previewStale ? [] : selectableItems(items);
  const chosen = selectable.filter((item) => selected.has(selectionKey(item)));
  // Staff share an invoice only with the details they can see; a report can go
  // without its class records once staff are told so.
  const notReady =
    CONTACTS_EDUCATION_EXTRAS &&
    chosen.some((item) =>
      item.kind === 'invoice'
        ? invoices.get(item.source_id)?.status !== 'ready'
        : records.get(item.source_id)?.status === 'loading'
    );
  const capacityBlockedItems = selectable.filter(
    (item) =>
      !selected.has(selectionKey(item)) &&
      selectionBlock(item, chosen, usage) === 'capacity'
  );
  const learningCapacityReached = capacityBlockedItems.some(
    (item) => item.kind !== 'invoice'
  );
  const invoicesCapacityReached =
    canViewInvoices &&
    capacityBlockedItems.some((item) => item.kind === 'invoice');
  const capacityNotice =
    learningCapacityReached && invoicesCapacityReached
      ? t('capacity_reached')
      : learningCapacityReached
        ? t('capacity_reached_learning')
        : invoicesCapacityReached
          ? t('capacity_reached_invoices')
          : null;

  return (
    <section className="space-y-4">
      <p className="text-muted-foreground text-sm">{t('preview_hint')}</p>
      {usage && (
        <p className="text-muted-foreground text-xs">
          {!canViewInvoices || usage.invoices === null
            ? t('capacity_learning', {
                learning: usage.learning,
                learningMax: usage.learningMax,
              })
            : t('capacity', {
                learning: usage.learning,
                learningMax: usage.learningMax,
                invoices: usage.invoices,
                invoicesMax: usage.invoicesMax,
              })}
        </p>
      )}
      {chosen.length >= PUBLISH_BATCH_LIMIT && (
        <p role="status">{t('batch_limit')}</p>
      )}
      {capacityNotice && <p role="status">{capacityNotice}</p>}
      <div
        aria-label={t('filter_kind')}
        className="flex flex-wrap gap-2"
        role="group"
      >
        {[undefined, ...ITEM_KINDS]
          .filter(
            (value) =>
              value === undefined ||
              (value === 'invoice'
                ? canViewInvoices
                : value === 'report'
                  ? canViewReports
                  : canViewScores)
          )
          .map((value) => (
            <Button
              aria-pressed={kind === value}
              disabled={previewMutating}
              key={value ?? 'all'}
              onClick={() => {
                if (previewMutating) return;
                move({ kind: value, offset: 0 });
              }}
              size="sm"
              variant={kind === value ? 'secondary' : 'outline'}
            >
              {value ? t(`kind.${value}`) : t('all_kinds')}
            </Button>
          ))}
      </div>
      {items.length === 0 ? (
        previewOutOfRange || previewStale ? (
          <LoadingRows />
        ) : (
          <p className="text-muted-foreground text-sm">{t('no_items')}</p>
        )
      ) : (
        <ul
          aria-busy={previewStale || preview.isRefetching || undefined}
          className={
            previewStale || preview.isRefetching
              ? 'divide-y rounded-lg border opacity-60'
              : 'divide-y rounded-lg border'
          }
        >
          {items.map((item) => {
            const key = selectionKey(item);
            const ticked = !previewStale && selected.has(key);
            return (
              <PreviewItem
                busy={previewBusy}
                canComment={canComment && !previewStale}
                childName={childName}
                invoice={invoices.get(item.source_id)}
                item={item}
                key={`${item.kind}:${item.source_id}`}
                onChanged={refresh}
                onOpen={() =>
                  setOpened((current) =>
                    toggleSelection(current, item.source_id)
                  )
                }
                onSelect={() =>
                  setSelected((current) => toggleSelection(current, key))
                }
                onWithdraw={(releaseId) => revoke.mutate(releaseId)}
                opened={opened.has(item.source_id)}
                report={records.get(item.source_id)}
                selectable={
                  isSelectable(item) &&
                  (ticked || selectionBlock(item, chosen, usage) === null)
                }
                selected={ticked}
                verificationId={verificationId}
                visibility={{ canViewAttendance, canViewPosts, canViewScores }}
                wsId={wsId}
              />
            );
          })}
        </ul>
      )}
      <Pager
        disabled={previewBusy || previewOutOfRange}
        onOffset={(next) => move({ kind, offset: next })}
        page={page}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={chosen.length === 0 || previewBusy || notReady}
          onClick={() => {
            if (previewBusy || notReady || chosen.length === 0) return;
            publish.mutate(chosen);
          }}
        >
          {t('publish_selected', { count: chosen.length })}
        </Button>
        {confirmRevoke ? (
          <>
            <Button
              disabled={previewBusy}
              onClick={() => {
                if (previewBusy) return;
                revoke.mutate(undefined);
              }}
              variant="destructive"
            >
              {t('confirm_revoke_family')}
            </Button>
            <Button
              disabled={revoke.isPending}
              onClick={() => {
                if (revoke.isPending) return;
                setConfirmRevoke(false);
              }}
              variant="ghost"
            >
              {t('cancel')}
            </Button>
          </>
        ) : (
          <Button
            disabled={previewBusy}
            onClick={() => {
              if (previewBusy) return;
              setConfirmRevoke(true);
            }}
            variant="outline"
          >
            {t('revoke_family')}
          </Button>
        )}
      </div>
    </section>
  );
}
