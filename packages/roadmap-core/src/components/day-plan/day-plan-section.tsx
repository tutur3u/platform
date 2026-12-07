import { CloudOff } from '@tuturuuu/icons';
import { useMemo, useState } from 'react';
import {
  type DayPlanState,
  monthOf,
  peopleOf,
  shiftMonth,
} from '../../day-plan/model';
import { localDay } from '../../live/feed';
import { EmptyState } from '../empty-state';
import { type Lang, type Messages, SectionHead } from '../shared';
import { DayPlanCalendar } from './day-plan-calendar';
import { DayPlanDay } from './day-plan-day';
import { DayPlanGate } from './day-plan-gate';
import { PersonSelect } from './person-select';

/**
 * The Day plan: a month calendar of the Tasks plan with each day's
 * completion, the selected day's items, and a person filter. Everything is
 * in the server payload; month, day and person changes only filter it. When
 * there is no plan to show (the public tab, no session, not staff) a gate
 * stands in its place.
 */
export function DayPlanSection({
  t,
  lang,
  state,
  now,
}: {
  t: Messages;
  lang: Lang;
  state: DayPlanState;
  now: number;
}) {
  const copy = t.dayPlan;
  const today = localDay(new Date(now).toISOString());
  const items = state.kind === 'ready' ? state.plan.items : [];
  const people = useMemo(() => peopleOf(items), [items]);
  const [selected, setSelected] = useState(today);
  const [month, setMonth] = useState(() => monthOf(today));
  const [person, setPerson] = useState<string | null>(null);

  return (
    <section
      className="grid min-w-0 scroll-mt-24 gap-[var(--rm-space-4)]"
      id="dayplan-section"
      aria-labelledby="dayplan-title"
    >
      {state.kind === 'locked' ||
      state.kind === 'signin' ||
      state.kind === 'forbidden' ? (
        <>
          <SectionHead id="dayplan-title" title={copy.title} t={t} />
          <DayPlanGate t={copy} lang={lang} kind={state.kind} />
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SectionHead id="dayplan-title" title={copy.title} t={t} />
            <PersonSelect
              t={copy}
              people={people}
              person={person}
              onChange={setPerson}
            />
          </div>
          {state.kind === 'unavailable' ? (
            <EmptyState
              tone="unknown"
              icon={<CloudOff size={18} />}
              title={copy.unavailableTitle}
            >
              {copy.unavailableBody}
            </EmptyState>
          ) : null}
          <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)] lg:items-start lg:gap-5">
            <DayPlanCalendar
              t={copy}
              lang={lang}
              items={items}
              person={person}
              month={month}
              today={today}
              selected={selected}
              onMonth={(delta) => {
                if (delta === 'today') {
                  setMonth(monthOf(today));
                  setSelected(today);
                } else setMonth((current) => shiftMonth(current, delta));
              }}
              onSelect={setSelected}
            />
            <DayPlanDay
              t={copy}
              lang={lang}
              items={items}
              person={person}
              day={selected}
              today={today}
              now={now}
            />
          </div>
        </>
      )}
    </section>
  );
}
