'use client';

import { Users } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Empty } from '@tuturuuu/ui/empty';
import { useLocale, useTranslations } from 'next-intl';
import { FeedbackField } from './feedback-field';
import { formatMark } from './mark-format';
import { MarkInput } from './mark-input';
import type { Student } from './use-marking-data';

/** What each student is marked on: a number, or done and not done. */
export type MarkingField =
  | {
      id: string;
      kind: 'mark';
      /** Names the field when there are several. */
      label: string | null;
      max: number | null;
      unit: string | null;
    }
  | { id: string; kind: 'tick'; label: string };

export interface MarkingEntry {
  approved: boolean;
  feedback: string | null;
  marks: Record<string, number | null>;
  ticks: Record<string, boolean>;
}

export interface MarkingChange {
  feedback?: string | null;
  mark?: { id: string; value: number | null };
  tick?: { id: string; value: boolean };
}

/** A whole class, one student per row, with marks and feedback side by side. */
export function MarkingList({
  entryOf,
  feedbackLimit,
  fields,
  onSave,
  readOnly,
  students,
}: {
  entryOf: (studentId: string) => MarkingEntry;
  feedbackLimit: number;
  fields: MarkingField[];
  onSave: (studentId: string, change: MarkingChange) => Promise<unknown>;
  readOnly: boolean;
  students: Student[];
}) {
  const t = useTranslations('teachMarking');
  const locale = useLocale();

  if (students.length === 0) {
    return (
      <div className="rounded-lg border border-border">
        <Empty
          description={t('no_students_body')}
          headingLevel={2}
          icon={Users}
          title={t('no_students')}
        />
      </div>
    );
  }

  return (
    <ul
      className="divide-y divide-border rounded-lg border border-border"
      data-mark-list
    >
      {students.map((student) => {
        const entry = entryOf(student.id);
        return (
          <li
            className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3 px-4 py-3 md:grid-cols-[minmax(9rem,1fr)_minmax(9rem,auto)_minmax(0,2fr)]"
            key={student.id}
          >
            <div className="flex min-h-9 flex-wrap items-center gap-x-2">
              <span className="wrap-anywhere font-medium">{student.name}</span>
              {entry.approved && (
                <Badge variant="success">{t('approval.APPROVED')}</Badge>
              )}
            </div>
            <div className="space-y-2">
              {fields.map((field) =>
                field.kind === 'mark' ? (
                  <div className="space-y-1" key={field.id}>
                    {field.label && (
                      <p className="wrap-anywhere max-w-40 text-muted-foreground text-xs">
                        {field.label}
                      </p>
                    )}
                    <div className="flex items-start gap-2">
                      <MarkInput
                        column={field.id}
                        disabled={readOnly}
                        label={
                          field.label
                            ? t('mark_in_column', {
                                column: field.label,
                                student: student.name,
                              })
                            : t('mark_for', { student: student.name })
                        }
                        max={field.max}
                        onSave={(value) =>
                          onSave(student.id, { mark: { id: field.id, value } })
                        }
                        value={entry.marks[field.id] ?? null}
                      />
                      <span className="whitespace-nowrap pt-2 text-muted-foreground text-sm">
                        {field.max === null
                          ? field.unit
                          : `/ ${formatMark(field.max, locale)}`}
                      </span>
                    </div>
                  </div>
                ) : (
                  <label
                    className="flex min-h-9 items-center gap-2 text-sm"
                    key={field.id}
                  >
                    <Checkbox
                      aria-label={t('mark_in_column', {
                        column: field.label,
                        student: student.name,
                      })}
                      checked={entry.ticks[field.id] ?? false}
                      disabled={readOnly}
                      onCheckedChange={(checked) => {
                        onSave(student.id, {
                          tick: { id: field.id, value: checked === true },
                          // The status line reports a failed save, and the box
                          // returns to what is saved.
                        }).catch(() => undefined);
                      }}
                    />
                    <span className="wrap-anywhere max-w-40">
                      {field.label}
                    </span>
                  </label>
                )
              )}
            </div>
            <div className="col-span-2 md:col-span-1">
              <FeedbackField
                disabled={readOnly}
                label={t('feedback_for', { student: student.name })}
                limit={feedbackLimit}
                onSave={(feedback) => onSave(student.id, { feedback })}
                phrasesOnFocus
                value={entry.feedback}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
