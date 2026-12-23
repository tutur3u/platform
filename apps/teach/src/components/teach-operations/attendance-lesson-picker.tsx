import type { WorkspaceUserGroupSession } from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { useFormatter, useTranslations } from 'next-intl';

export function AttendanceLessonPicker({
  lessonId,
  lessons,
  onSelect,
}: {
  lessonId: string | null;
  lessons: WorkspaceUserGroupSession[];
  onSelect: (lessonId: string) => void;
}) {
  const t = useTranslations('teachOperations');
  const format = useFormatter();

  return (
    <fieldset className="space-y-3 rounded-lg border border-border bg-card p-4">
      <legend className="sr-only">{t('selectLesson')}</legend>
      <p className="text-sm">{t('selectLesson')}</p>
      <div className="flex flex-wrap gap-2">
        {lessons.map((lesson) => (
          <Button
            aria-pressed={lesson.id === lessonId}
            key={lesson.id}
            onClick={() => {
              if (lesson.id !== lessonId) onSelect(lesson.id);
            }}
            type="button"
            variant={lesson.id === lessonId ? 'secondary' : 'outline'}
          >
            {[
              format.dateTimeRange(
                new Date(lesson.startsAt),
                new Date(lesson.endsAt),
                {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: lesson.startTimezone,
                }
              ),
              lesson.title,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}
