'use client';

import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { ArrowLeft, Megaphone, SearchX, Users } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { parseAsString, useQueryState } from 'nuqs';
import { useState } from 'react';
import {
  isFamilyUnavailableError,
  isNotFoundError,
  isOwnFamilyError,
  isPortalDisabledError,
  revokeParentPortal,
  verifyParentPortalFamily,
} from './api';
import {
  type ClassFamily,
  listPortalClasses,
  NO_CLASS,
  publishToFamilies,
  readPortalClass,
  withdrawReleases,
} from './class-api';
import {
  ClassList,
  type ClassRow,
  classFilters,
  shownClasses,
} from './class-list';
import {
  type Filters,
  GROUPS,
  type Group,
  isFiltered,
  linkOf,
  monthsOf,
  NO_FILTERS,
  planSend,
  type SendPlan,
  shownFamilies,
  type Ticks,
  withTicks,
} from './class-model';
import { ClassToolbar } from './class-toolbar';
import { ClassView, familyKey } from './class-view';
import { ItemPanel } from './item-panel';
import { LoadingRows } from './loading-rows';
import {
  ConfirmDialog,
  SendDialog,
  type SendOutcome,
  SendResultNote,
} from './send-dialogs';

type Panel = { group: Group; familyKey: string | null };
type Asking =
  | { type: 'send'; plan: SendPlan; classIds: string[] }
  | { type: 'verify' | 'stop'; family: ClassFamily };

/** Every class with what is waiting, one class in detail, and one send. */
export function ClassPortal({
  onMessage,
  wsId,
}: {
  /** Starts a message to one class. */
  onMessage: (classId: string) => void;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const queryClient = useQueryClient();
  const [classId, setClassId] = useQueryState(
    'class',
    parseAsString.withOptions({ history: 'push' })
  );
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [ticks, setTicks] = useState<Ticks>(new Map());
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [panel, setPanel] = useState<Panel | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [done, setDone] = useState(0);
  const [outcome, setOutcome] = useState<SendOutcome | null>(null);

  const base = ['parent-portal', wsId];
  const retry = (count: number, error: unknown) =>
    !isNotFoundError(error) && !isPortalDisabledError(error) && count < 2;
  const overview = useQuery({
    queryKey: [...base, 'classes'],
    queryFn: () => listPortalClasses(wsId),
    retry,
  });
  const classes = overview.data
    ? [
        ...overview.data.classes,
        ...(overview.data.unclassed > 0
          ? [
              {
                id: NO_CLASS,
                name: t('by_class.no_class'),
                published: true,
                students: overview.data.unclassed,
                linked: 0,
              },
            ]
          : []),
      ]
    : [];
  const current = classes.find((info) => info.id === classId);
  // One open class needs only its own families; the rest stay as they were.
  const listed = current ? [current] : classes;
  const details = useQueries({
    queries: listed.map((info) => ({
      queryKey: [...base, 'class', info.id],
      queryFn: () => readPortalClass(wsId, info.id),
      refetchOnWindowFocus: false,
      retry,
    })),
  });
  const rows = listed.map((info, index): ClassRow => {
    const query = details[index];
    if (query?.data)
      return { info, state: { status: 'ready', data: query.data } };
    if (query?.isError && !query.isFetching) {
      return {
        info,
        state: { status: 'error', retry: () => void query.refetch() },
      };
    }
    return { info, state: { status: 'loading' } };
  });

  const refresh = () => {
    queryClient.removeQueries({ queryKey: base, type: 'inactive' });
    return queryClient.invalidateQueries({ queryKey: base });
  };
  const send = useMutation({
    mutationFn: ({ plan }: { plan: SendPlan; classIds: string[] }) =>
      publishToFamilies(
        wsId,
        plan.families.map(({ family, items }) => ({
          verificationId: family.verificationId as string,
          items,
        })),
        true,
        setDone
      ),
    onSuccess: async (results, { classIds, plan }) => {
      const errors = new Map(
        results.flatMap((result) =>
          'error' in result ? [[result.verificationId, result.error]] : []
        )
      );
      const errorOf = (family: ClassFamily) =>
        errors.get(family.verificationId ?? '');
      const written = new Map(
        results.flatMap((result) =>
          'published' in result
            ? [[result.verificationId, result.published]]
            : []
        )
      );
      const reached = plan.families.filter(({ family }) => !errorOf(family));
      setOutcome({
        classIds,
        sent: reached.reduce((total, { items }) => total + items.length, 0),
        // Taking back an update would hide what the family read before it. When
        // the server skipped an item, a colleague shared it first.
        added: reached.flatMap(({ family, items }) =>
          written.get(family.verificationId as string) === items.length
            ? items
                .filter((item) => item.release_state !== 'published')
                .map(({ kind, source_id }) => ({
                  verificationId: family.verificationId as string,
                  kind,
                  source_id,
                }))
            : []
        ),
        parents: new Set(reached.map(({ family }) => family.parentId)).size,
        failed: plan.families.flatMap(({ family }) => {
          const error = errorOf(family);
          return error ? [{ family, error }] : [];
        }),
        held: plan.held,
      });
      setTicks(new Map());
      setChosen(new Set());
      setPanel(null);
      await refresh();
      setAsking(null);
    },
  });
  const undo = useMutation({
    mutationFn: async ({ added, classIds }: SendOutcome) => {
      // The release IDs exist only since the send, so read them back.
      const fresh = await Promise.all(
        classIds.map((id) => readPortalClass(wsId, id))
      );
      const wanted = new Set(
        added.map((item) =>
          [item.verificationId, item.kind, item.source_id].join('/')
        )
      );
      const releases = new Map<string, string>();
      for (const { families } of fresh) {
        for (const { items, verificationId } of families) {
          for (const item of items) {
            const key = [verificationId, item.kind, item.source_id].join('/');
            if (
              wanted.has(key) &&
              verificationId &&
              item.release_id &&
              item.release_state !== 'revoked'
            ) {
              releases.set(item.release_id, verificationId);
            }
          }
        }
      }
      return withdrawReleases(
        wsId,
        [...releases].map(([releaseId, verificationId]) => ({
          releaseId,
          verificationId,
        }))
      );
    },
    onSuccess: (failed) => {
      if (failed > 0) {
        toast.error(t('by_class.undo_failed', { count: failed }));
        return;
      }
      setOutcome(null);
      toast.success(t('by_class.undone'));
    },
    onError: () => toast.error(t('action_failed')),
    onSettled: refresh,
  });
  const verify = useMutation({
    mutationFn: (family: ClassFamily) =>
      verifyParentPortalFamily(wsId, family.linkId as string),
    onSuccess: () => toast.success(t('verified')),
    onError: (error) =>
      toast.error(
        t(
          isPortalDisabledError(error)
            ? 'portal_disabled'
            : isFamilyUnavailableError(error)
              ? 'family_unavailable'
              : isOwnFamilyError(error)
                ? 'own_family'
                : 'action_failed'
        )
      ),
    onSettled: async () => {
      await refresh();
      setAsking(null);
    },
  });
  const stop = useMutation({
    mutationFn: (family: ClassFamily) =>
      revokeParentPortal(wsId, family.verificationId as string),
    onSuccess: () => toast.success(t('family_revoked')),
    onError: (error) =>
      toast.error(
        t(isNotFoundError(error) ? 'family_not_found' : 'action_failed')
      ),
    onSettled: async () => {
      setPanel(null);
      await refresh();
      setAsking(null);
    },
  });

  if (overview.isPending) return <LoadingRows />;
  if (overview.isError) {
    return (
      <div className="flex flex-wrap items-center gap-3" role="alert">
        <p className="text-destructive text-sm">
          {t(
            isPortalDisabledError(overview.error)
              ? 'portal_disabled'
              : 'unavailable'
          )}
        </p>
        <Button
          disabled={overview.isFetching}
          onClick={() => void overview.refetch()}
          size="sm"
          variant="outline"
        >
          {t('records.retry')}
        </Button>
      </div>
    );
  }
  if (classes.length === 0) {
    return (
      <Empty
        description={t('by_class.empty_hint')}
        icon={Users}
        title={t('by_class.empty')}
      />
    );
  }

  const busy = send.isPending || undo.isPending;
  const changeFilters = (next: Filters) => {
    setFilters(next);
    setOutcome(null);
  };
  const go = (id: string | null) => {
    void setClassId(id);
    // The month and kind of mark carry over; the rest belong to one view.
    setFilters({ ...NO_FILTERS, month: filters.month, marks: filters.marks });
    setPanel(null);
    setOutcome(null);
  };

  const visible = current ? rows : shownClasses(rows, filters, ticks);
  const picked = visible.filter((row) => chosen.has(row.info.id));
  const scope = current || picked.length === 0 ? visible : picked;
  const loading = scope.some((row) => row.state.status === 'loading');
  const ready = scope.flatMap(({ info, state }) =>
    state.status === 'ready' ? [{ id: info.id, data: state.data }] : []
  );
  const plan = planSend(
    ready.map(({ data }) => data),
    current ? filters : classFilters(filters),
    ticks
  );
  const loaded = rows.flatMap(({ state }) =>
    state.status === 'ready' ? [state.data] : []
  );
  const access = loaded[0];
  const groups = GROUPS.filter(
    (group) =>
      !access ||
      (group === 'invoice'
        ? access.canViewInvoices
        : group === 'report'
          ? access.canViewReports
          : access.canViewScores)
  );
  const families = current ? (loaded[0]?.families ?? []) : [];
  const shown = shownFamilies(families, filters);
  const steps = shown.filter((family) => linkOf(family) === 'ready');
  const opened = panel?.familyKey
    ? families.find((family) => familyKey(family) === panel.familyKey)
    : undefined;
  const step = opened ? steps.indexOf(opened) : -1;
  const stepTo = (family: ClassFamily | undefined) =>
    panel && family && step >= 0
      ? () => setPanel({ ...panel, familyKey: familyKey(family) })
      : undefined;
  const previous = stepTo(steps[step - 1]);
  const next = stepTo(steps[step + 1]);
  const classParents = new Set(
    families
      .filter((family) => linkOf(family) === 'ready')
      .map((family) => family.parentId)
  ).size;
  const state = current ? rows[0]?.state : undefined;
  const noMatch = (
    <Empty
      action={
        <Button onClick={() => changeFilters(NO_FILTERS)} variant="outline">
          {t('by_class.clear_filters')}
        </Button>
      }
      dashed
      icon={SearchX}
      title={t('by_class.no_match')}
    />
  );

  return (
    <div className="space-y-4">
      {current && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <Button
              className="-ml-3"
              onClick={() => go(null)}
              size="sm"
              variant="ghost"
            >
              <ArrowLeft />
              {t('by_class.all_classes')}
            </Button>
            <h2 className="wrap-anywhere font-semibold text-xl">
              {current.name}
            </h2>
          </div>
          {current.id !== NO_CLASS && (
            <Button
              disabled={classParents === 0}
              onClick={() => onMessage(current.id)}
              variant="outline"
            >
              <Megaphone />
              {t('by_class.message_class')}
            </Button>
          )}
        </div>
      )}
      {current && !current.published && (
        <p className="text-sm text-warning">
          {t('by_class.course_hidden_hint')}
        </p>
      )}
      <ClassToolbar
        canViewScores={groups.includes('mark')}
        filters={filters}
        inClass={Boolean(current)}
        months={monthsOf(loaded.flatMap((data) => data.families))}
        onChange={changeFilters}
      />
      {outcome && (
        <SendResultNote
          onUndo={() => undo.mutate(outcome)}
          outcome={outcome}
          undoing={undo.isPending}
        />
      )}
      {state?.status === 'loading' ? (
        <LoadingRows />
      ) : state?.status === 'error' ? (
        <div className="flex flex-wrap items-center gap-3" role="alert">
          <p className="text-destructive text-sm">
            {t('by_class.class_failed')}
          </p>
          <Button onClick={state.retry} size="sm" variant="outline">
            {t('records.retry')}
          </Button>
        </div>
      ) : current ? (
        families.length === 0 ? (
          <Empty icon={Users} title={t('by_class.empty_class')} />
        ) : shown.length === 0 ? (
          noMatch
        ) : (
          <ClassView
            disabled={busy}
            families={shown}
            filters={filters}
            groups={groups}
            onOpen={(group, family) =>
              setPanel({ group, familyKey: family ? familyKey(family) : null })
            }
            onTick={(picks, on) => setTicks(withTicks(ticks, picks, on))}
            onVerify={(family) => setAsking({ type: 'verify', family })}
            ticks={ticks}
          />
        )
      ) : visible.length === 0 ? (
        noMatch
      ) : (
        <ClassList
          chosen={chosen}
          disabled={busy}
          filters={filters}
          groups={groups}
          onChoose={(ids, on) => {
            const nextChosen = new Set(chosen);
            for (const id of ids) {
              if (on) nextChosen.add(id);
              else nextChosen.delete(id);
            }
            setChosen(nextChosen);
          }}
          onOpen={go}
          rows={visible}
          ticks={ticks}
        />
      )}
      {state?.status !== 'error' && (
        <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background p-4 shadow-sm">
          <p aria-live="polite" className="text-sm">
            {loading
              ? t('by_class.counting')
              : plan.total > 0
                ? t('by_class.ready_to_send', {
                    count: plan.total,
                    parents: plan.parents,
                  })
                : t('by_class.nothing_to_send')}
          </p>
          <Button
            className="w-full sm:w-auto"
            disabled={loading || busy || plan.total === 0}
            onClick={() => {
              setDone(0);
              setAsking({
                type: 'send',
                plan,
                classIds: ready.map(({ id }) => id),
              });
            }}
          >
            {current
              ? t('by_class.send_class', { parents: plan.parents })
              : picked.length > 0
                ? t('by_class.send_chosen', { count: picked.length })
                : isFiltered(filters)
                  ? t('by_class.send_shown', { count: visible.length })
                  : t('by_class.send_all')}
          </Button>
        </div>
      )}

      {asking?.type === 'send' && (
        <SendDialog
          done={done}
          filtered={isFiltered(filters)}
          onClose={() => setAsking(null)}
          onConfirm={() => send.mutate(asking)}
          open
          pending={send.isPending}
          plan={asking.plan}
          title={
            current
              ? t('by_class.confirm_class', {
                  name: current.name,
                  parents: asking.plan.parents,
                })
              : t('by_class.confirm_classes', {
                  count: asking.classIds.length,
                  parents: asking.plan.parents,
                })
          }
        />
      )}
      {(asking?.type === 'verify' || asking?.type === 'stop') && (
        <ConfirmDialog
          confirm={t(
            asking.type === 'verify'
              ? 'by_class.verify_yes'
              : 'confirm_revoke_family'
          )}
          description={t(
            asking.type === 'verify'
              ? 'by_class.verify_hint'
              : 'by_class.stop_hint'
          )}
          destructive={asking.type === 'stop'}
          onClose={() => setAsking(null)}
          onConfirm={() =>
            asking.type === 'verify'
              ? verify.mutate(asking.family)
              : stop.mutate(asking.family)
          }
          open
          pending={verify.isPending || stop.isPending}
          title={t(
            asking.type === 'verify'
              ? 'by_class.verify_title'
              : 'by_class.stop_title',
            {
              child: asking.family.childName ?? t('unnamed_child'),
              parent: asking.family.parentName ?? t('unnamed_guardian'),
            }
          )}
        />
      )}
      {current && access && (
        <ItemPanel
          access={access}
          className={current.name}
          disabled={busy}
          families={shown}
          family={opened}
          filters={filters}
          group={panel?.group ?? 'report'}
          groups={groups}
          onChanged={refresh}
          onClose={() => setPanel(null)}
          onFilters={changeFilters}
          onGroup={(group) => panel && setPanel({ ...panel, group })}
          onStep={{ ...(previous && { previous }), ...(next && { next }) }}
          onStopSharing={(family) => setAsking({ type: 'stop', family })}
          onTick={(picks, on) => setTicks(withTicks(ticks, picks, on))}
          open={panel !== null && (panel.familyKey === null || Boolean(opened))}
          ticks={ticks}
          wsId={wsId}
        />
      )}
    </div>
  );
}
