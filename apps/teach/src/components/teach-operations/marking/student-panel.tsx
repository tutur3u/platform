'use client';

import type {
  TeachIndicator,
  TeachIndicatorValue,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { useIsMobile } from '@tuturuuu/ui/hooks/use-mobile';
import { Label } from '@tuturuuu/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@tuturuuu/ui/sheet';
import { useTranslations } from 'next-intl';
import { FeedbackField } from './feedback-field';
import { MarkInput } from './mark-input';
import type { Student } from './use-marking-data';

export const GRADEBOOK_FEEDBACK_LIMIT = 2000;

/** One student's mark and feedback, beside the gradebook it belongs to. */
export function StudentPanel({
  indicator,
  mark,
  onClose,
  onSave,
  onSelect,
  readOnly,
  student,
  students,
}: {
  indicator: TeachIndicator;
  mark: TeachIndicatorValue | undefined;
  onClose: () => void;
  onSave: (
    change: Partial<Pick<TeachIndicatorValue, 'feedback' | 'value'>>
  ) => Promise<unknown>;
  onSelect: (studentId: string) => void;
  readOnly: boolean;
  student: Student;
  students: Student[];
}) {
  const t = useTranslations('teachMarking');
  const isMobile = useIsMobile();
  const position = students.findIndex(({ id }) => id === student.id);
  const previous = students[position - 1];
  const next = students[position + 1];

  return (
    // Not modal: the gradebook beside it stays usable.
    <Sheet modal={false} onOpenChange={(open) => !open && onClose()} open>
      <SheetContent
        className={isMobile ? 'max-h-[80dvh] rounded-t-2xl' : undefined}
        onInteractOutside={(event) => event.preventDefault()}
        side={isMobile ? 'bottom' : 'right'}
      >
        <SheetHeader className="pr-12">
          <SheetTitle className="wrap-anywhere">{student.name}</SheetTitle>
          <SheetDescription className="wrap-anywhere">
            {indicator.name}
          </SheetDescription>
        </SheetHeader>
        {/* A new student starts with fresh fields. */}
        <div
          className="space-y-4 overflow-y-auto px-4 py-1"
          key={`${student.id}:${indicator.id}`}
        >
          <div className="space-y-2">
            <Label>{t('mark')}</Label>
            <div className="flex items-center gap-2" data-mark-list>
              <MarkInput
                className="w-24 text-lg"
                column={indicator.id}
                disabled={readOnly}
                label={t('mark_for', { student: student.name })}
                max={null}
                onSave={(value) => onSave({ value })}
                value={mark?.value ?? null}
              />
              <span className="text-muted-foreground text-sm">
                {indicator.unit}
              </span>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="student-feedback">{t('feedback')}</Label>
            <FeedbackField
              disabled={readOnly}
              id="student-feedback"
              label={t('feedback_for', { student: student.name })}
              limit={GRADEBOOK_FEEDBACK_LIMIT}
              onSave={(feedback) => onSave({ feedback })}
              rows={4}
              value={mark?.feedback ?? null}
            />
          </div>
          <p className="text-muted-foreground text-xs">
            {t('gradebook_audience')}
          </p>
        </div>
        <SheetFooter className="flex-row justify-between">
          <Button
            disabled={!previous}
            onClick={() => previous && onSelect(previous.id)}
            variant="outline"
          >
            {t('previous')}
          </Button>
          <Button disabled={!next} onClick={() => next && onSelect(next.id)}>
            {t('next_student')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
