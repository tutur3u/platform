'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ExternalLink,
  Gauge,
  History,
  MessageSquare,
  MessageSquareText,
  Plus,
  Users,
} from '@tuturuuu/icons';
import {
  deleteWorkspaceCourseIndicator,
  restoreWorkspaceCourseIndicator,
  type TeachIndicator,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { Empty } from '@tuturuuu/ui/empty';
import { toast } from '@tuturuuu/ui/sonner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tuturuuu/ui/table';
import { cn } from '@tuturuuu/utils/format';
import { useFormatter, useTranslations } from 'next-intl';
import { useState } from 'react';
import { LEARN_APP_URL } from '@/constants/common';
import { Link } from '@/i18n/navigation';
import { ColumnDialog } from './marking/column-dialog';
import { ConfirmDeleteDialog } from './marking/confirm-delete-dialog';
import { ItemMenu } from './marking/item-menu';
import { MarkInput } from './marking/mark-input';
import { MarkingError, MarkingSkeleton } from './marking/query-states';
import { SaveStatus } from './marking/save-status';
import { StudentPanel } from './marking/student-panel';
import {
  gradebookKey,
  useGradebook,
  useStudents,
} from './marking/use-marking-data';

type OpenDialog =
  | { kind: 'add' }
  | { indicator: TeachIndicator; kind: 'delete' | 'edit' }
  | null;

export function GradebookPanel({
  courseId,
  wsId,
}: {
  courseId: string;
  wsId: string;
}) {
  const t = useTranslations('teachMarking');
  const format = useFormatter();
  const queryClient = useQueryClient();
  const studentsQuery = useStudents(wsId, courseId);
  const { query, save } = useGradebook(wsId, courseId);
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const [selected, setSelected] = useState<{
    indicatorId: string;
    studentId: string;
  } | null>(null);

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: gradebookKey(wsId, courseId) });
  const restore = useMutation({
    mutationFn: ({ id }: { id: string; name: string }) =>
      restoreWorkspaceCourseIndicator(wsId, courseId, id),
    onError: () => toast.error(t('restore_error')),
    onSettled: refresh,
    onSuccess: (_data, { name }) => toast.success(t('restored', { name })),
  });
  const remove = useMutation({
    mutationFn: ({ id }: TeachIndicator) =>
      deleteWorkspaceCourseIndicator(wsId, courseId, id),
    onError: (error) =>
      toast.error(
        'status' in error && error.status === 409
          ? t('delete_in_use')
          : t('delete_error')
      ),
    onSettled: refresh,
    onSuccess: (_data, { id, name }) => {
      setDialog(null);
      setSelected(null);
      toast.success(t('deleted', { name }), {
        action: {
          label: t('undo'),
          onClick: () => restore.mutate({ id, name }),
        },
        duration: 10_000,
      });
    },
  });

  if (studentsQuery.isPending || query.isPending) return <MarkingSkeleton />;
  if (!studentsQuery.data || !query.data) {
    return (
      <MarkingError
        onRetry={() => {
          void studentsQuery.refetch();
          void query.refetch();
        }}
      />
    );
  }

  const students = studentsQuery.data;
  const { indicators, permissions, removed, values } = query.data;
  const marks = new Map(
    values.map((mark) => [`${mark.user_id}:${mark.indicator_id}`, mark])
  );
  const markOf = (studentId: string, indicatorId: string) =>
    marks.get(`${studentId}:${indicatorId}`);
  const selectedStudent = students.find(({ id }) => id === selected?.studentId);
  const selectedIndicator = indicators.find(
    ({ id }) => id === selected?.indicatorId
  );
  const deleting =
    dialog?.kind === 'delete'
      ? values.filter((mark) => mark.indicator_id === dialog.indicator.id)
      : [];
  const addButton = permissions.create ? (
    <Button onClick={() => setDialog({ kind: 'add' })}>
      <Plus aria-hidden className="size-4" />
      {t('add_column')}
    </Button>
  ) : undefined;

  return (
    <section className={cn('space-y-3', selected && 'xl:mr-88')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SaveStatus courseId={courseId} />
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="ghost">
            <a
              href={`${LEARN_APP_URL}/${wsId}/marks`}
              rel="noreferrer"
              target="_blank"
            >
              <ExternalLink aria-hidden className="size-4" />
              {t('open_learn')}
            </a>
          </Button>
          {removed.length > 0 && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  <History aria-hidden className="size-4" />
                  {t('deleted_columns')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="max-h-80 max-w-80 overflow-y-auto"
              >
                <DropdownMenuLabel className="font-normal text-muted-foreground text-xs">
                  {t('restore_help')}
                </DropdownMenuLabel>
                {removed.map((column) => (
                  <DropdownMenuItem
                    disabled={restore.isPending}
                    key={column.id}
                    onSelect={() => restore.mutate(column)}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {column.name}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {format.dateTime(new Date(column.removed_at), {
                        day: '2-digit',
                        month: '2-digit',
                      })}
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {indicators.length > 0 && addButton}
        </div>
      </div>

      {indicators.length === 0 ? (
        <Empty
          action={addButton}
          className="rounded-lg border border-border"
          description={t('no_columns_body')}
          headingLevel={2}
          icon={Gauge}
          title={t('no_columns')}
        />
      ) : students.length === 0 ? (
        <Empty
          className="rounded-lg border border-border"
          description={t('no_students_body')}
          headingLevel={2}
          icon={Users}
          title={t('no_students')}
        />
      ) : (
        <div
          className="overflow-hidden rounded-lg border border-border"
          data-mark-list
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="sticky left-0 z-10 h-auto bg-background py-4 align-top">
                  {t('student')}
                </TableHead>
                {indicators.map((indicator) => {
                  const href = `/${wsId}/metrics/${indicator.id}?course=${courseId}`;
                  const marked = students.filter(
                    ({ id }) =>
                      (markOf(id, indicator.id)?.value ?? null) !== null
                  ).length;
                  return (
                    <TableHead
                      className="h-auto py-2 align-top"
                      key={indicator.id}
                    >
                      <div className="flex items-center gap-1">
                        <Link
                          className="max-w-48 truncate rounded-sm font-medium text-foreground underline-offset-4 hover:underline"
                          href={href}
                          title={indicator.name}
                        >
                          {indicator.name}
                        </Link>
                        <ItemMenu
                          href={href}
                          name={indicator.name}
                          onDelete={
                            permissions.delete
                              ? () => setDialog({ indicator, kind: 'delete' })
                              : undefined
                          }
                          onEdit={
                            permissions.update
                              ? () => setDialog({ indicator, kind: 'edit' })
                              : undefined
                          }
                        />
                      </div>
                      <span className="font-normal text-muted-foreground text-xs tabular-nums">
                        {t('progress', { marked, total: students.length })}
                      </span>
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {students.map((student) => (
                <TableRow
                  data-state={
                    selected?.studentId === student.id ? 'selected' : undefined
                  }
                  key={student.id}
                >
                  <TableHead
                    className="sticky left-0 z-10 max-w-40 truncate bg-background font-medium text-foreground sm:max-w-none"
                    scope="row"
                    title={student.name}
                  >
                    {student.name}
                  </TableHead>
                  {indicators.map((indicator) => {
                    const mark = markOf(student.id, indicator.id);
                    const target = {
                      column: indicator.name,
                      student: student.name,
                    };
                    const FeedbackIcon = mark?.feedback
                      ? MessageSquareText
                      : MessageSquare;
                    return (
                      <TableCell key={indicator.id}>
                        <div className="flex items-start gap-1">
                          <MarkInput
                            column={indicator.id}
                            disabled={!permissions.update}
                            label={t('mark_in_column', target)}
                            max={null}
                            onSave={(value) =>
                              save({
                                indicator_id: indicator.id,
                                user_id: student.id,
                                value,
                              })
                            }
                            value={mark?.value ?? null}
                          />
                          <Button
                            aria-label={t(
                              mark?.feedback
                                ? 'edit_feedback'
                                : 'write_feedback',
                              target
                            )}
                            className={cn(
                              'size-9',
                              mark?.feedback
                                ? 'text-primary'
                                : 'text-muted-foreground/60'
                            )}
                            onClick={() =>
                              setSelected({
                                indicatorId: indicator.id,
                                studentId: student.id,
                              })
                            }
                            size="icon"
                            variant="ghost"
                          >
                            <FeedbackIcon aria-hidden className="size-4" />
                          </Button>
                        </div>
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {selectedStudent && selectedIndicator && (
        <StudentPanel
          indicator={selectedIndicator}
          mark={markOf(selectedStudent.id, selectedIndicator.id)}
          onClose={() => setSelected(null)}
          onSave={(change) =>
            save({
              ...change,
              indicator_id: selectedIndicator.id,
              user_id: selectedStudent.id,
            })
          }
          onSelect={(studentId) =>
            setSelected({ indicatorId: selectedIndicator.id, studentId })
          }
          readOnly={!permissions.update}
          student={selectedStudent}
          students={students}
        />
      )}
      {(dialog?.kind === 'add' || dialog?.kind === 'edit') && (
        <ColumnDialog
          courseId={courseId}
          indicator={dialog.kind === 'edit' ? dialog.indicator : undefined}
          onClose={() => setDialog(null)}
          wsId={wsId}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDeleteDialog
          description={t('delete_column_body', {
            feedback: deleting.filter((mark) => mark.feedback).length,
            marks: deleting.filter((mark) => mark.value !== null).length,
          })}
          name={dialog.indicator.name}
          onClose={() => setDialog(null)}
          onConfirm={() => remove.mutate(dialog.indicator)}
          pending={remove.isPending}
        />
      )}
    </section>
  );
}
