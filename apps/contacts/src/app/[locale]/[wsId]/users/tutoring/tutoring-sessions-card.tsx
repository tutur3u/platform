'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CalendarPlus,
  Download,
  GraduationCap,
  Loader2,
  RotateCcw,
  Trash2,
} from '@tuturuuu/icons';
import type {
  TutoringAttendanceStatus,
  TutoringSessionRecord,
} from '@tuturuuu/internal-api';
import { updateTutoringSession } from '@tuturuuu/internal-api';
import type { ListTutoringSessionsParams } from '@tuturuuu/internal-api/tutoring';
import { deleteTutoringSession } from '@tuturuuu/internal-api/tutoring';
import type { TutoringPolicy } from '@tuturuuu/internal-api/tutoring-policy';
import type { UserGroup } from '@tuturuuu/types/primitives/UserGroup';
import { Button } from '@tuturuuu/ui/button';
import { DataTable } from '@tuturuuu/ui/custom/tables/data-table';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useWorkspaceActor } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { scheduleCampuses } from './tutoring-campus';
import { TutoringChangeTeacherDialog } from './tutoring-change-teacher-dialog';
import { isTutoringContentRestricted } from './tutoring-errors';
import {
  runTutoringExport,
  type TutoringExportFormat,
} from './tutoring-export';
import {
  buildTutoringExportRangeSelection,
  canExportTutoringFormat,
  isTutoringSessionFiltered,
  toIsoDate,
  type TutoringSessionFilters,
} from './tutoring-filters';
import { TutoringParentMessageDialog } from './tutoring-parent-message-dialog';
import { buildTutoringSessionColumns } from './tutoring-session-columns';
import { TutoringSessionFiltersBar } from './tutoring-session-filters';
import { getDisplayName } from './tutoring-types';

const EXPORT_FORMATS: TutoringExportFormat[] = [
  'detailed-csv',
  'detailed-xlsx',
  'payroll-csv',
  'payroll-xlsx',
];

interface TutoringSessionsPagination {
  count: number;
  page: number;
  pageSize: number;
}

interface TutoringSessionsActions {
  /** Opens the window for a new session. */
  onCreate: () => void;
  onFiltersChange: (next: Partial<TutoringSessionFilters>) => void;
  onMark: (id: string, status: TutoringAttendanceStatus) => void;
  onParamsChange: (params: { page?: number; pageSize?: string }) => void;
  onResetFilters: () => void;
}

interface Props {
  actions: TutoringSessionsActions;
  canManage: boolean;
  canReassignTeacher: boolean;
  campusRows?: TutoringSessionRecord[];
  exportQuery: ListTutoringSessionsParams;
  error: string | null;
  filters: TutoringSessionFilters;
  groups: UserGroup[];
  isLoading: boolean;
  isRefreshing: boolean;
  isMarking: boolean;
  onRetry: () => void;
  locale: string;
  pagination: TutoringSessionsPagination;
  policy: TutoringPolicy;
  sessions: TutoringSessionRecord[];
  wsId: string;
}

function SessionsEmptyState({
  canManage,
  isFiltered,
  onCreate,
  onReset,
}: {
  canManage: boolean;
  isFiltered: boolean;
  onCreate: () => void;
  onReset: () => void;
}) {
  const t = useTranslations('ws-tutoring');

  return (
    <div className="flex flex-col items-center justify-center gap-3 px-4 py-14 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-dynamic-purple/25 bg-dynamic-purple/10 text-dynamic-purple">
        <GraduationCap className="h-6 w-6" />
      </span>
      <div className="space-y-1">
        <p className="font-medium">
          {isFiltered ? t('no_sessions_filtered') : t('no_sessions')}
        </p>
        <p className="mx-auto max-w-sm text-muted-foreground text-sm">
          {isFiltered
            ? t('no_sessions_filtered_description')
            : t('no_sessions_description')}
        </p>
      </div>
      {isFiltered ? (
        <Button onClick={onReset} variant="outline">
          {t('reset_filters')}
        </Button>
      ) : canManage ? (
        <Button onClick={onCreate}>
          <CalendarPlus className="h-4 w-4" />
          {t('create')}
        </Button>
      ) : null}
    </div>
  );
}

export function TutoringSessionsCard({
  actions,
  canManage,
  canReassignTeacher,
  campusRows,
  exportQuery,
  error,
  filters,
  groups,
  isLoading,
  isRefreshing,
  isMarking,
  onRetry,
  locale,
  pagination,
  policy,
  sessions,
  wsId,
}: Props) {
  const t = useTranslations('ws-tutoring');
  const tCommon = useTranslations();
  const actor = useWorkspaceActor();
  const exportScope = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    exportScope.current = Symbol(wsId);
    return () => {
      exportScope.current = null;
    };
  }, [wsId]);
  const queryClient = useQueryClient();
  const optionRows = campusRows ?? sessions;
  const campuses = useMemo(
    () => scheduleCampuses(policy, groups, optionRows, filters.campus ?? ''),
    [policy, groups, optionRows, filters.campus]
  );
  const [parentMessageSession, setParentMessageSession] =
    useState<TutoringSessionRecord | null>(null);
  const [reassigningSession, setReassigningSession] =
    useState<TutoringSessionRecord | null>(null);
  const [editingSession, setEditingSession] =
    useState<TutoringSessionRecord | null>(null);
  const [deletingSession, setDeletingSession] =
    useState<TutoringSessionRecord | null>(null);
  const [draftContent, setDraftContent] = useState('');
  const [isExporting, setIsExporting] = useState(false);
  const canExportDetailed = canExportTutoringFormat(exportQuery, 'detailed');
  const canExportPayroll = canExportTutoringFormat(exportQuery, 'payroll');
  const updateContent = useMutation({
    mutationFn: ({ id, content }: { id: string; content: string }) =>
      updateTutoringSession(wsId, id, { content }),
    onSuccess: () => {
      toast.success(t('content_updated'));
      setEditingSession(null);
      void queryClient.invalidateQueries({
        queryKey: ['tutoring-sessions', wsId],
      });
    },
    onError: (error) =>
      toast.error(
        isTutoringContentRestricted(error)
          ? t('content_restricted')
          : t('content_update_failed')
      ),
  });
  const deleteSession = useMutation({
    mutationFn: (id: string) => deleteTutoringSession(wsId, id),
    onSuccess: () => {
      toast.success(t('session_deleted'));
      setDeletingSession(null);
      if (sessions.length === 1 && pagination.page > 1) {
        actions.onParamsChange({ page: pagination.page - 1 });
      }
      for (const key of [
        'tutoring-sessions',
        'tutoring-session-stats',
        'tutoring-queue',
      ]) {
        void queryClient.invalidateQueries({ queryKey: [key, wsId] });
      }
    },
    onError: (error) =>
      toast.error(
        isTutoringContentRestricted(error)
          ? t('content_restricted')
          : t('session_delete_failed')
      ),
  });

  const handleExport = async (format: TutoringExportFormat) => {
    const scope = exportScope.current;
    setIsExporting(true);
    try {
      const rowCount = await runTutoringExport({
        format,
        ...(format === 'detailed-xlsx' && {
          supportUnavailable: t('export_support_unavailable'),
          assertActive: () => {
            if (!actor) throw new Error('No signed-in user');
            if (!scope || scope !== exportScope.current) {
              throw new Error('Workspace changed');
            }
            actor.assertActive();
          },
        }),
        query: exportQuery as Record<string, string | number | undefined>,
        wsId,
      });
      toast.success(t('export_ready', { count: rowCount }));
    } catch {
      toast.error(t('export_failed'));
    } finally {
      setIsExporting(false);
    }
  };

  const columns = ({ t: tableT }: { t: ReturnType<typeof useTranslations> }) =>
    buildTutoringSessionColumns({
      canManage,
      canReassignTeacher,
      isMarking,
      locale,
      policy,
      onChangeTeacher: setReassigningSession,
      onEditContent: (session) => {
        setEditingSession(session);
        setDraftContent(session.content);
      },
      onDelete: setDeletingSession,
      onMark: actions.onMark,
      onParentMessage: setParentMessageSession,
      t,
      tableT,
    });

  const checkingCampus =
    filters.campus && (isLoading || isRefreshing) && !error;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-lg tracking-tight">
            {t('schedule_title')}
          </h3>
          <p className="text-muted-foreground text-sm">
            {t('schedule_description')}
          </p>
          {checkingCampus || isRefreshing ? (
            <p
              className="flex items-center gap-1 text-muted-foreground text-xs"
              role="status"
            >
              <Loader2 className="h-3 w-3 animate-spin" />
              {checkingCampus ? (
                <span className="sr-only">{t('loading_campus')}</span>
              ) : (
                <span className="sr-only">{tCommon('common.loading')}</span>
              )}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {filters.campus ? (
            <p className="max-w-52 text-muted-foreground text-xs">
              {t('export_all_campuses')}
            </p>
          ) : null}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button disabled={isExporting} size="sm" variant="outline">
                <Download className="h-4 w-4" />
                {tCommon('common.export')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuLabel>
                {filters.campus ? t('export_all_campuses') : t('export_scope')}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {EXPORT_FORMATS.map((format) => {
                const blocked = format.startsWith('payroll')
                  ? !canExportPayroll
                  : !canExportDetailed;
                return (
                  <DropdownMenuItem
                    disabled={blocked}
                    key={format}
                    onClick={() => void handleExport(format)}
                  >
                    {t(`export_${format.replace('-', '_')}`)}
                  </DropdownMenuItem>
                );
              })}
              {canExportDetailed ? null : (
                <p className="max-w-64 px-2 py-1.5 text-muted-foreground text-xs">
                  {t('export_range_required')}
                </p>
              )}
              {canExportPayroll ? null : (
                <p className="max-w-64 px-2 py-1.5 text-muted-foreground text-xs">
                  {t('payroll_invalid_range')}
                </p>
              )}
              {!canExportDetailed && filters.dateRange !== 'custom' ? (
                <DropdownMenuItem
                  onSelect={() =>
                    actions.onFiltersChange(
                      buildTutoringExportRangeSelection(
                        filters.dateRange,
                        toIsoDate(new Date())
                      )
                    )
                  }
                >
                  <CalendarPlus className="h-4 w-4" />
                  {t('export_choose_range')}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>

          {canManage ? (
            <Button onClick={actions.onCreate} size="sm">
              <CalendarPlus className="h-4 w-4" />
              {t('create')}
            </Button>
          ) : null}
        </div>
      </div>

      <TutoringSessionFiltersBar
        campuses={campuses}
        filters={filters}
        groups={groups}
        onChange={actions.onFiltersChange}
        onReset={actions.onResetFilters}
        wsId={wsId}
      />

      {error ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dynamic-red/25 bg-dynamic-red/5 px-4 py-10 text-center">
          <p className="font-medium text-sm">{error}</p>
          <Button onClick={onRetry} size="sm" variant="outline">
            <RotateCcw className="h-4 w-4" />
            {t('retry')}
          </Button>
        </div>
      ) : isLoading ? (
        <div
          aria-label={t('loading_sessions')}
          className="space-y-3 rounded-xl border p-4"
          role="status"
        >
          <div className="grid grid-cols-3 gap-3 border-b pb-3 md:grid-cols-6">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton className="h-4 w-full" key={index} />
            ))}
          </div>
          {Array.from({ length: 5 }, (_, index) => (
            <div
              className="grid grid-cols-3 gap-3 py-2 md:grid-cols-6"
              key={index}
            >
              {Array.from({ length: 6 }, (_, cell) => (
                <Skeleton className="h-5 w-full" key={cell} />
              ))}
            </div>
          ))}
        </div>
      ) : (
        <DataTable
          columnGenerator={columns}
          count={pagination.count}
          data={sessions}
          disableSearch
          emptyState={
            <SessionsEmptyState
              canManage={canManage}
              isFiltered={isTutoringSessionFiltered(filters)}
              onCreate={actions.onCreate}
              onReset={actions.onResetFilters}
            />
          }
          hideToolbar
          namespace="tutoring-sessions-table"
          pageIndex={pagination.page > 0 ? pagination.page - 1 : 0}
          pageSize={pagination.pageSize}
          setParams={actions.onParamsChange}
          t={tCommon}
        />
      )}

      <TutoringParentMessageDialog
        onOpenChange={(open) => !open && setParentMessageSession(null)}
        session={parentMessageSession}
        wsId={wsId}
      />
      {reassigningSession ? (
        <TutoringChangeTeacherDialog
          key={reassigningSession.id}
          onClose={() => setReassigningSession(null)}
          session={reassigningSession}
          wsId={wsId}
        />
      ) : null}
      <Dialog
        onOpenChange={(open) => {
          if (!open && !updateContent.isPending) setEditingSession(null);
        }}
        open={Boolean(editingSession)}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('edit_content')}</DialogTitle>
            <DialogDescription>
              {editingSession?.content_linked
                ? t('content_linked_hint')
                : t('edit_content_description')}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            aria-label={t('content')}
            maxLength={10_000}
            onChange={(event) => setDraftContent(event.target.value)}
            rows={6}
            value={draftContent}
          />
          <Button
            disabled={updateContent.isPending}
            onClick={() => {
              if (!editingSession) return;
              // Saving the untouched notes would stop them following the class.
              if (
                editingSession.content_linked &&
                draftContent === editingSession.content
              ) {
                setEditingSession(null);
                return;
              }
              updateContent.mutate({
                id: editingSession.id,
                content: draftContent,
              });
            }}
          >
            {t('save_content')}
          </Button>
        </DialogContent>
      </Dialog>
      <Dialog
        onOpenChange={(open) => {
          if (!open && !deleteSession.isPending) setDeletingSession(null);
        }}
        open={Boolean(deletingSession)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('delete_session')}</DialogTitle>
            <DialogDescription>
              {t('delete_session_description')}
            </DialogDescription>
            {deletingSession ? (
              <p className="font-medium text-sm">
                {getDisplayName(deletingSession.student)} ·{' '}
                {deletingSession.session_date} ·{' '}
                {String(deletingSession.start_time).slice(0, 5)}
              </p>
            ) : null}
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button
              disabled={deleteSession.isPending}
              onClick={() => setDeletingSession(null)}
              variant="outline"
            >
              {tCommon('common.cancel')}
            </Button>
            <Button
              disabled={deleteSession.isPending}
              onClick={() =>
                deletingSession && deleteSession.mutate(deletingSession.id)
              }
              variant="destructive"
            >
              {deleteSession.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              {t('delete_session')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
