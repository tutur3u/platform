import { useQuery } from '@tanstack/react-query';
import type {
  WorkspaceUser,
  WorkspaceUserAttendance,
} from '@tuturuuu/types/primitives/WorkspaceUser';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useToast } from '@tuturuuu/ui/hooks/use-toast';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { resolveUserDisplayName } from '@tuturuuu/utils/name-helper';
import { format } from 'date-fns';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import {
  type AttendanceDayRow,
  buildAttendanceDayRows,
  loadAttendanceDay,
  type SelectableAttendanceStatus,
} from '../lib/attendance-day';
import { contactsApiPath } from '../lib/contacts-api';
import { formatSessionTimeRange } from './group-attendance-utils';

interface AttendanceDialogProps {
  wsId: string;
  isOpen: boolean;
  onClose: () => void;
  date: Date;
  user: WorkspaceUser;
  onAttendanceUpdated: () => void;
  /** The person's marks on this day. */
  marks: WorkspaceUserAttendance[];
  /** Limits the dialog to the page's own classes. */
  groupIds?: string[];
}

export function AttendanceDialog({
  wsId,
  isOpen,
  onClose,
  date,
  user,
  onAttendanceUpdated,
  marks,
  groupIds,
}: AttendanceDialogProps) {
  const t = useTranslations();
  const tAttendance = useTranslations('ws-user-group-attendance');
  const locale = useLocale();
  const { toast } = useToast();
  const dateStr = format(date, 'yyyy-MM-dd');

  const [saving, setSaving] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [choice, setChoice] = useState<{
    key: string;
    status: SelectableAttendanceStatus;
  } | null>(null);

  const dayQuery = useQuery({
    queryKey: [
      'workspaces',
      wsId,
      'users',
      user.id,
      'attendance-day',
      dateStr,
      groupIds?.slice().sort() ?? null,
    ],
    queryFn: () =>
      loadAttendanceDay({ date: dateStr, groupIds, userId: user.id, wsId }),
    refetchOnWindowFocus: false,
  });

  const rows = useMemo(
    () =>
      dayQuery.data
        ? buildAttendanceDayRows({ ...dayQuery.data, marks })
        : undefined,
    [dayQuery.data, marks]
  );
  const editableRows = rows?.filter(({ editing }) => editing !== 'none') ?? [];
  // Several lessons: the person chooses, nothing is assumed.
  const selected =
    editableRows.find(({ key }) => key === selectedKey) ??
    (editableRows.length === 1 ? editableRows[0]! : null);
  const status =
    selected && choice?.key === selected.key
      ? choice.status
      : (selected?.status ?? null);
  const canSave =
    !!selected && !saving && (selected.editing !== 'clear' || status === null);

  const statusLabels = {
    ABSENT: t('ws-user-attendance.absent'),
    LATE: tAttendance('late'),
    PRESENT: t('ws-user-attendance.present'),
  };
  const statusOptions: Array<{
    label: string;
    value: SelectableAttendanceStatus;
  }> = [
    { label: statusLabels.PRESENT, value: 'PRESENT' },
    { label: statusLabels.ABSENT, value: 'ABSENT' },
    { label: statusLabels.LATE, value: 'LATE' },
    { label: tAttendance('summary_not_marked'), value: null },
  ];

  const lessonLabel = ({ editing, lesson, sessionId }: AttendanceDayRow) => {
    if (editing === 'clear') return tAttendance('mark_without_lesson');
    if (!lesson)
      return sessionId === null ? tAttendance('no_session_for_day') : null;
    return [
      formatSessionTimeRange(lesson, locale),
      lesson.title,
      editing === 'none' ? tAttendance('cancelled_session') : null,
    ]
      .filter(Boolean)
      .join(' · ');
  };

  const handleSubmit = async () => {
    if (!selected || !canSave) return;
    setSaving(true);

    try {
      const res = await fetch(
        contactsApiPath(
          `/api/v1/workspaces/${wsId}/user-groups/${selected.groupId}/attendance`
        ),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify([
            {
              user_id: user.id,
              status: status ?? 'NONE',
              date: dateStr,
              session_id: selected.sessionId,
            },
          ]),
        }
      );
      if (!res.ok) throw new Error(`Attendance save failed: ${res.status}`);
    } catch (error) {
      console.error('Error updating attendance:', error);
      toast({ title: tAttendance('save_error'), variant: 'destructive' });
      setSaving(false);
      return;
    }

    toast({ title: tAttendance('save_success') });
    onAttendanceUpdated();
    setSaving(false);
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('workspace-users-tabs.attendance')}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          <div>
            <p className="font-semibold">
              {resolveUserDisplayName(user, { fallback: '-' })}
            </p>
            <p className="text-muted-foreground text-sm">
              {date.toLocaleDateString(locale, {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })}
            </p>
          </div>

          {dayQuery.isError ? (
            <div role="alert" className="space-y-3">
              <p className="text-sm">{tAttendance('load_error')}</p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void dayQuery.refetch()}
              >
                {tAttendance('retry')}
              </Button>
            </div>
          ) : !rows ? (
            <LoadingRegion srLabel={t('common.loading')}>
              <div className="space-y-2">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-14 w-full" />
              </div>
            </LoadingRegion>
          ) : !rows.length ? (
            <p className="text-muted-foreground text-sm">
              {t('ws-user-groups.no_groups')}
            </p>
          ) : (
            <>
              <fieldset className="space-y-2">
                <legend className="mb-2 font-semibold text-sm">
                  {tAttendance('select_session')}
                </legend>
                {rows.map((row) => {
                  const isSelected = row.key === selected?.key;
                  const label = lessonLabel(row);
                  return (
                    <Button
                      key={row.key}
                      aria-pressed={isSelected}
                      className="h-auto w-full justify-between whitespace-normal text-left"
                      disabled={saving || row.editing === 'none'}
                      onClick={() => setSelectedKey(row.key)}
                      type="button"
                      variant={isSelected ? 'secondary' : 'outline'}
                    >
                      <span className="min-w-0">
                        <span className="block break-words font-medium">
                          {row.className}
                        </span>
                        {label ? (
                          <span className="block break-words text-muted-foreground text-xs">
                            {label}
                          </span>
                        ) : null}
                      </span>
                      <span
                        className={cn(
                          'shrink-0 text-xs',
                          row.status === 'PRESENT' && 'text-dynamic-green',
                          row.status === 'ABSENT' && 'text-dynamic-red',
                          row.status === 'LATE' && 'text-dynamic-yellow',
                          !row.status && 'text-muted-foreground'
                        )}
                      >
                        {row.status
                          ? statusLabels[row.status]
                          : tAttendance('summary_not_marked')}
                      </span>
                    </Button>
                  );
                })}
              </fieldset>

              {selected ? (
                <fieldset className="space-y-2">
                  <legend className="mb-2 font-semibold text-sm">
                    {t('common.status')}
                  </legend>
                  {selected.editing === 'clear' ? (
                    <p className="text-muted-foreground text-sm">
                      {tAttendance('mark_without_lesson_help')}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    {statusOptions.map(({ label, value }) => (
                      <Button
                        key={label}
                        aria-pressed={status === value}
                        disabled={
                          saving ||
                          (selected.editing === 'clear' && value !== null)
                        }
                        onClick={() =>
                          setChoice({ key: selected.key, status: value })
                        }
                        type="button"
                        variant={status === value ? 'default' : 'outline'}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                </fieldset>
              ) : null}
            </>
          )}
        </div>
        <DialogFooter>
          <Button onClick={handleSubmit} disabled={!canSave}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
