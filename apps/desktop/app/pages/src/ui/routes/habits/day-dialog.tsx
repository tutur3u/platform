import { lazy, Suspense } from 'react';
import { localDay } from '../../../../../src/shared/habits';
import { Loading } from '../../components/loading';
import { useI18n } from '../../i18n';
import { wordsFor } from './amounts';
import { HabitDialog } from './dialog';

const DateCalendar = lazy(() => import('../../components/date-calendar'));

/** Chooses which day the page shows. Nothing is logged here. */
export function DayDialog({
  day,
  pick,
  close,
}: {
  day: string;
  pick: (day: string) => void;
  close: () => void;
}) {
  const t = wordsFor(useI18n().language);
  return (
    <HabitDialog title={t.chooseDay} description={t.chooseDayHint} close={close}>
      <Suspense fallback={<Loading className="h-72" />}>
        <DateCalendar
          value={day}
          min="1900-01-01"
          max={localDay(new Date())}
          onPick={(next) => {
            pick(next);
            close();
          }}
        />
      </Suspense>
    </HabitDialog>
  );
}
