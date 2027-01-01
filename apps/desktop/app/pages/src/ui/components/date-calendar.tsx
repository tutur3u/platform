import { Calendar } from '@tuturuuu/ui/calendar';
import { enGB } from 'react-day-picker/locale/en-GB';
import { vi } from 'react-day-picker/locale/vi';
import { useEffect, useRef } from 'react';
import { useI18n } from '../i18n';
import { dayOf } from '../lib/dates';

/** Which day a week begins with. Monday, unless the person chose another. */
export type FirstDay = 'monday' | 'sunday' | 'saturday';
const FIRST = { sunday: 0, monday: 1, saturday: 6 } as const;

const local = (day?: string) => { const time = dayOf(day); if (time === null) return undefined; const date = new Date(time); return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()); };
const stored = (date: Date) => [String(date.getFullYear()).padStart(4, '0'), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');

/** The shared calendar for one day. A file of its own, so it is only fetched when someone opens it. */
export default function DateCalendar({ value, min, max, firstDay = 'monday', onPick }: { value: string; min?: string; max?: string; firstDay?: FirstDay; onPick: (day: string) => void }) {
  const { t, language } = useI18n();
  const frame = useRef<HTMLDivElement>(null);
  const [day, before, after] = [local(value), local(min), local(max)];
  // The shared calendar gives its month buttons and lists no names.
  useEffect(() => {
    const names = [t('date.previousMonth'), t('date.year'), t('date.month'), t('date.nextMonth')];
    frame.current?.querySelectorAll('.border-b > button, .border-b [role=combobox]').forEach((control, index) => control.setAttribute('aria-label', names[index] ?? ''));
  });
  return (
    <div ref={frame}>
      <Calendar mode="single" autoFocus locale={language === 'vi' ? vi : enGB} preferences={{ weekStartsOn: FIRST[firstDay] }} selected={day} defaultMonth={day ?? after ?? before}
        disabled={[...(before ? [{ before }] : []), ...(after ? [{ after }] : [])]}
        // Pressing the chosen day again keeps it.
        onSelect={(next) => onPick(next ? stored(next) : value)} />
    </div>
  );
}
