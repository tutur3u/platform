'use client';

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import {
  isFamilyUnavailableError,
  isGuardianLimitError,
  isNotFoundError,
  isPortalDisabledError,
  isStalePreviewError,
  listParentPortalFamilies,
  type ParentPortalFamily,
  type ParentPortalItemKind,
  type ParentPortalPreviewItem,
  previewParentPortalFamily,
  publishParentPortalItems,
  revokeParentPortal,
  verifyParentPortalFamily,
} from './api';
import {
  PUBLISH_BATCH_LIMIT,
  selectableItems,
  selectionBlock,
  toggleSelection,
} from './selection';
import { LoadingRows } from './loading-rows';
import { Pager } from './pager';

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
                onOpen={setFamilyId}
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

function FamilyRow({
  disabled = false,
  family,
  onOpen,
  selected,
  wsId,
}: {
  disabled?: boolean;
  family: ParentPortalFamily;
  onOpen: (id: string) => void;
  selected: boolean;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const queryClient = useQueryClient();
  const active = family.verification_id && !family.revoked_at;
  const eligible = family.eligible !== false;
  const hidden = family.hidden_releases ?? 0;
  const verify = useMutation({
    mutationFn: () => verifyParentPortalFamily(wsId, family.link_id),
    onSuccess: async (verificationId) => {
      toast.success(t('verified'));
      queryClient.removeQueries({
        queryKey: ['parent-portal', wsId, 'preview'],
        type: 'inactive',
      });
      onOpen(verificationId);
      queryClient.removeQueries({
        queryKey: ['parent-portal', wsId, 'families'],
        type: 'inactive',
      });
      await queryClient.invalidateQueries({
        queryKey: ['parent-portal', wsId, 'families'],
      });
    },
    onError: (error) =>
      toast.error(
        isPortalDisabledError(error)
          ? t('portal_disabled')
          : isFamilyUnavailableError(error)
            ? t('family_unavailable')
            : t('action_failed')
      ),
  });

  return (
    <li className={`rounded-lg border p-3 ${selected ? 'border-primary' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">
            {family.child_name ?? t('unnamed_child')}
          </p>
          <p className="truncate text-muted-foreground text-xs">
            {t('guardian', {
              name: family.parent_name ?? t('unnamed_guardian'),
            })}
          </p>
        </div>
        {active ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">
              {t('shared_count', { count: family.active_releases })}
            </Badge>
            {hidden > 0 && (
              <Badge variant="destructive">
                {t('hidden_count', { count: hidden })}
              </Badge>
            )}
            {!eligible && <Badge variant="outline">{t('ineligible')}</Badge>}
            <Button
              disabled={disabled}
              onClick={() => {
                if (!disabled) onOpen(family.verification_id as string);
              }}
              size="sm"
              variant="outline"
            >
              {t('open')}
            </Button>
          </div>
        ) : (
          <Button
            disabled={disabled || verify.isPending || !eligible}
            onClick={() => {
              if (!disabled) verify.mutate();
            }}
            size="sm"
          >
            {family.revoked_at ? t('reverify') : t('verify')}
          </Button>
        )}
      </div>
      {!eligible && (
        <p className="mt-2 text-muted-foreground text-xs">
          {t('ineligible_hint')}
        </p>
      )}
    </li>
  );
}

function FamilyPreview({
  onRevoked,
  verificationId,
  wsId,
}: {
  onRevoked: (verificationId: string) => void;
  verificationId: string;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<Set<string>>(new Set());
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
      publishParentPortalItems(wsId, verificationId, items),
    onSuccess: async (count) => {
      setSelected(new Set());
      await refresh();
      toast.success(t('published', { count }));
    },
    onError: async (error) => {
      setSelected(new Set());
      await refresh();
      toast.error(
        isStalePreviewError(error)
          ? t('preview_stale')
          : isGuardianLimitError(error)
            ? t('guardian_limit')
            : isFamilyUnavailableError(error)
              ? t('family_unavailable')
              : isNotFoundError(error)
                ? t('item_not_found')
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

  const { canViewInvoices, canViewReports, canViewScores, items, page, usage } =
    preview.data;
  const previewStale = preview.isPlaceholderData;
  const previewMutating = publish.isPending || revoke.isPending;
  const previewBusy = previewStale || preview.isRefetching || previewMutating;
  const previewOutOfRange = items.length === 0 && offset > 0;
  const selectable = previewStale ? [] : selectableItems(items);
  const chosen = selectable.filter((item) => selected.has(selectionKey(item)));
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
            const label =
              item.kind === 'invoice' && item.amount !== null
                ? t('invoice_line', {
                    amount: item.amount,
                    paid: item.paid_amount ?? '',
                    currency: item.currency ?? '',
                  })
                : (item.title ?? t(`kind.${item.kind}`));
            return (
              <li
                className="flex flex-wrap items-center gap-3 p-3"
                key={`${item.kind}:${item.source_id}`}
              >
                <Checkbox
                  aria-label={t('select_item', { item: label })}
                  checked={!previewStale && selected.has(selectionKey(item))}
                  disabled={
                    previewBusy ||
                    item.release_state === 'published' ||
                    item.release_state === 'unavailable' ||
                    (!selected.has(selectionKey(item)) &&
                      selectionBlock(item, chosen, usage) !== null)
                  }
                  onCheckedChange={() => {
                    if (previewBusy) return;
                    setSelected((current) =>
                      toggleSelection(current, selectionKey(item))
                    );
                  }}
                />
                <div className="min-w-0 flex-1">
                  <p className="wrap-anywhere font-medium">{label}</p>
                  <p className="text-muted-foreground text-xs">
                    {t(`kind.${item.kind}`)}
                    {item.grade ? ` · ${item.grade}` : ''}
                  </p>
                  {item.release_state === 'unavailable' && (
                    <p className="mt-1 text-muted-foreground text-xs">
                      {t('unavailable_hint')}
                    </p>
                  )}
                  {item.kind === 'report' && (
                    <div className="mt-2 space-y-2 whitespace-pre-wrap wrap-anywhere text-sm">
                      {item.result && <p>{item.result}</p>}
                      {item.feedback && (
                        <div>
                          <p className="font-medium">{t('feedback')}</p>
                          <p>{item.feedback}</p>
                        </div>
                      )}
                    </div>
                  )}
                  {item.kind === 'invoice' && (
                    <p className="mt-1 wrap-anywhere text-muted-foreground text-xs">
                      {item.invoice_created_at && (
                        <time dateTime={item.invoice_created_at}>
                          {new Intl.DateTimeFormat(locale, {
                            dateStyle: 'medium',
                            // The centre's calendar day, whatever the viewer's zone.
                            timeZone: 'Asia/Ho_Chi_Minh',
                          }).format(new Date(item.invoice_created_at))}{' '}
                          ·{' '}
                        </time>
                      )}
                      {item.source_id}
                    </p>
                  )}
                </div>
                <Badge
                  variant={
                    item.release_state === 'changed' ||
                    item.release_state === 'unavailable'
                      ? 'destructive'
                      : 'outline'
                  }
                >
                  {t(`state.${item.release_state}`)}
                </Badge>
                {item.release_id &&
                (item.release_state === 'published' ||
                  item.release_state === 'changed' ||
                  item.release_state === 'unavailable') ? (
                  <Button
                    aria-label={t('withdraw_item', { item: label })}
                    disabled={previewBusy}
                    onClick={() => {
                      if (previewBusy) return;
                      revoke.mutate(item.release_id as string);
                    }}
                    size="sm"
                    variant="ghost"
                  >
                    {t('withdraw')}
                  </Button>
                ) : null}
              </li>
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
          disabled={chosen.length === 0 || previewBusy}
          onClick={() => {
            if (previewBusy || chosen.length === 0) return;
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
