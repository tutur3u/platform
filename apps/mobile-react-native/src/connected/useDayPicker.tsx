import React, { useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import type { Locale } from '../l10n';
import { formatDateKey, parseDateKey } from '../logic/shared/zonedTime';
import { DueDateSheet } from './DueDateSheet';

const NOBODY = () => {};

/**
 * Asks for one day, written as `YYYY-MM-DD`. `pickDay` answers with null when
 * the person closes the calendar. Days after `last` cannot be chosen.
 */
export function useDayPicker({
  title,
  today,
  last,
  locale,
}: {
  readonly title: string;
  readonly today: string;
  readonly last?: string;
  readonly locale: Locale;
}) {
  const [asked, setAsked] = useState<{ current: string | null } | null>(null);
  const answer = useRef<(day: string | null) => void>(NOBODY);
  const finish = (day: string | null) => {
    setAsked(null);
    answer.current(day);
    answer.current = NOBODY;
  };
  const pickDay = (current: string | null) => {
    Keyboard.dismiss();
    setAsked({ current });
    return new Promise<string | null>((resolve) => {
      answer.current = resolve;
    });
  };
  const sheet = asked ? (
    <DueDateSheet
      title={title}
      value={parseDateKey(asked.current ?? '')}
      today={parseDateKey(today) ?? { year: 2026, month: 1, day: 1 }}
      locale={locale}
      onSelect={(picked) => {
        const day = formatDateKey(picked);
        if (!last || day <= last) finish(day);
      }}
      onClose={() => finish(null)}
    />
  ) : null;
  return { pickDay, sheet };
}
