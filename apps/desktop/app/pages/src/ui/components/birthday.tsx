import { Input } from '@tuturuuu/ui/input';
import { type KeyboardEvent, useId, useState } from 'react';
import { type Birthday, birthdayOf, nextBirthday, parseBirthday } from '../../domain/birthday';
import { useI18n } from '../i18n';
import { dateLocale } from '../lib/dates';
import { useMinute, useRelativeTimes } from '../relative-times';

const pad = (value: number, size = 2) => String(value).padStart(size, '0');

/** A birthday as words: the day, then how many days are left and the age when the year is known. */
export function useBirthdays() {
  const { t, language } = useI18n();
  const relative = useRelativeTimes();
  useMinute();
  const day = ({ year, month, day: date }: Birthday) => new Intl.DateTimeFormat(dateLocale(language), {
    day: 'numeric', month: 'short', timeZone: 'UTC', ...(year !== undefined && { year: 'numeric' as const }),
  }).format(Date.UTC(year ?? 2000, month - 1, date));
  const left = (birthday: Birthday) => {
    if (!relative) return '';
    const now = new Date();
    const { days, age } = nextBirthday(birthday, `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
    const when = new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(days, 'day').toLocaleLowerCase(language);
    return age ? t('birthday.turns', { age, when }) : when;
  };
  return {
    day: (value: unknown) => { const birthday = birthdayOf(value); return birthday ? day(birthday) : String(value ?? ''); },
    left: (value: unknown) => { const birthday = birthdayOf(value); return birthday ? left(birthday) : ''; },
    full: (value: unknown) => {
      const birthday = birthdayOf(value);
      return birthday ? [day(birthday), left(birthday)].filter(Boolean).join(' · ') : String(value ?? '');
    },
  };
}

export function BirthdayText({ value }: { value: string }) {
  const birthdays = useBirthdays();
  const left = birthdays.left(value);
  const birthday = birthdayOf(value);
  const date = birthday && `${birthday.year === undefined ? '-' : pad(birthday.year, 4)}-${pad(birthday.month)}-${pad(birthday.day)}`;
  return <time dateTime={date ?? undefined}>{birthdays.day(value)}{left && <span className="font-normal"> · {left}</span>}</time>;
}

/** Takes a birthday the way people write it and shows how it was understood. Anything unclear is kept as typed and refused on saving. */
export function BirthdayInput({ id, value, label, compact, autoFocus, onChange, onBlur, onKeyDown }: {
  id?: string; value: string; label?: string;
  /** In a table cell: without the line below. */
  compact?: boolean; autoFocus?: boolean;
  onChange: (value: string) => void; onBlur?: () => void; onKeyDown?: (event: KeyboardEvent) => void;
}) {
  const { t } = useI18n();
  const birthdays = useBirthdays();
  const hint = useId();
  const [text, setText] = useState(() => birthdays.day(value));
  const birthday = birthdayOf(value);
  const wrong = text.trim() !== '' && !birthday;
  const input = (
    <Input id={id} aria-label={label} aria-describedby={compact ? undefined : hint} aria-invalid={wrong || undefined} autoFocus={autoFocus} className={compact ? 'h-8' : undefined}
      value={text} placeholder={t('birthday.placeholder')} onBlur={onBlur} onKeyDown={onKeyDown}
      onChange={(event) => { setText(event.target.value); onChange(parseBirthday(event.target.value, true) ?? event.target.value); }} />
  );
  if (compact) return input;
  return (
    <div className="space-y-1">
      {input}
      <p id={hint} aria-live="polite" className="text-muted-foreground text-xs">
        {birthday ? <><BirthdayText value={value} />{birthday.month === 2 && birthday.day === 29 && ` · ${t('birthday.leap')}`}</> : t(wrong ? 'birthday.unclear' : 'birthday.hint')}
      </p>
    </div>
  );
}
