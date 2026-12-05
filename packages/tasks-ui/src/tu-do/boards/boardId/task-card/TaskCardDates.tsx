import { Calendar, CheckCircle2, CircleSlash, Clock } from '@tuturuuu/icons';
import type { Task } from '@tuturuuu/types/primitives/Task';
import type { TaskList } from '@tuturuuu/types/primitives/TaskList';
import { Badge } from '@tuturuuu/ui/badge';
import { useCalendarPreferences } from '@tuturuuu/ui/hooks/use-calendar-preferences';
import { cn } from '@tuturuuu/utils/format';
import { getTimeFormatPattern } from '@tuturuuu/utils/time-helper';
import { format, formatDistance } from 'date-fns';
import { enUS, vi } from 'date-fns/locale';
import { useLocale, useTranslations } from 'next-intl';
import { shouldShowTaskStartDate } from '../../../shared/task-due-date-visibility';
import { getListTextColorClass } from '../../../utils/taskColorUtils';
import { formatSmartDate } from '../../../utils/taskDateUtils';

const utcDate = {
  en: new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }),
  vi: new Intl.DateTimeFormat('vi', { dateStyle: 'medium', timeZone: 'UTC' }),
};

export function formatTaskCardUtcDate(date: Date, locale: string) {
  return utcDate[locale === 'vi' ? 'vi' : 'en'].format(date);
}

type CardDateProps = {
  task: Task;
  taskList?: TaskList;
  now: Date | null;
};

function useTaskCardDateFormats() {
  const t = useTranslations('common');
  const locale = useLocale();
  const dateLocale = locale === 'vi' ? vi : enUS;
  const { timeFormat } = useCalendarPreferences();
  const timePattern = getTimeFormatPattern(timeFormat);
  return {
    t,
    dateLocale,
    absolute: (date: Date) => formatTaskCardUtcDate(date, locale),
    exact: (date: Date) =>
      format(date, `MMM dd '${t('at')}' ${timePattern}`, {
        locale: dateLocale,
      }),
    relative: (date: Date) =>
      formatSmartDate(
        date,
        {
          today: t('today'),
          tomorrow: t('tomorrow'),
          yesterday: t('yesterday'),
        },
        dateLocale
      ),
  };
}

export function TaskCardDates({
  task,
  taskList,
  now,
  showDueDate,
  overdue,
}: CardDateProps & { showDueDate: boolean; overdue: boolean }) {
  const { t, absolute, exact, relative } = useTaskCardDateFormats();
  const startDate = task.start_date ? new Date(task.start_date) : null;
  const endDate = task.end_date ? new Date(task.end_date) : null;
  const showStart =
    startDate &&
    (!now || startDate > now) &&
    shouldShowTaskStartDate({
      completedAt: task.completed_at,
      closedAt: task.closed_at,
      listStatus: taskList?.status,
      startDate: task.start_date,
    });
  if (!showStart && !showDueDate) return null;

  return (
    <div className="mb-1 space-y-0.5 text-[10px] leading-snug">
      {showStart && (
        <div className="flex items-center gap-1 text-muted-foreground">
          <Clock className="h-2.5 w-2.5 shrink-0" />
          <span className="truncate">
            {t('starts_at', {
              date: now ? relative(startDate) : absolute(startDate),
            })}
          </span>
        </div>
      )}
      {showDueDate && endDate && (
        <div
          className={cn(
            'flex items-center gap-1',
            overdue ? 'font-medium text-destructive' : 'text-muted-foreground'
          )}
        >
          <Calendar className="h-2.5 w-2.5 shrink-0" />
          <span className="truncate">
            {t('due_at', { date: now ? relative(endDate) : absolute(endDate) })}
          </span>
          {overdue ? (
            <Badge
              variant="destructive"
              className="ml-1 h-4 px-1 font-semibold text-[9px] tracking-wide"
            >
              {t('overdue')}
            </Badge>
          ) : now ? (
            <span className="ml-1 hidden text-[10px] text-muted-foreground md:inline">
              {exact(endDate)}
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}

export function TaskCardResolvedDate({ task, taskList, now }: CardDateProps) {
  const { t, dateLocale, absolute, exact } = useTaskCardDateFormats();
  const closed = taskList?.status === 'closed';
  const value = closed ? task.closed_at : task.completed_at;
  if (!value) return null;
  const date = new Date(value);
  const Icon = closed ? CircleSlash : CheckCircle2;

  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-1',
        getListTextColorClass(taskList?.color)
      )}
    >
      <Icon className="h-2.5 w-2.5 shrink-0" />
      <span className="truncate">
        {closed ? t('closed') : t('completed')}{' '}
        {now
          ? formatDistance(date, now, { addSuffix: true, locale: dateLocale })
          : absolute(date)}
      </span>
      {now && (
        <span className="ml-1 hidden shrink-0 text-[10px] text-muted-foreground md:inline">
          {exact(date)}
        </span>
      )}
    </div>
  );
}
