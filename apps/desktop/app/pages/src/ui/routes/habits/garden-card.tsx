import { Check, Lock, Sprout } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useState } from 'react';
import {
  DAY_POINTS,
  WEEK_POINTS,
  levelOf,
  rewards,
  startOf,
  unlocks,
} from '../../../../../src/shared/habit-garden';
import type { Book } from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { wordsFor } from './amounts';
import { HabitDialog } from './dialog';
import { Scene, plantsOf } from './garden';

export function GardenCard({ book, today }: { book: Book; today: string }) {
  const { language } = useI18n();
  const t = wordsFor(language);
  const number = (value: number) => value.toLocaleString(language);
  const [open, show] = useState(false);
  const points = rewards(book);
  const level = levelOf(points);
  const next = startOf(level + 1);
  const part = (points - startOf(level)) / (next - startOf(level));
  // Undoing and logging again says nothing the second time.
  const highest = useRef(level);
  useEffect(() => {
    if (level <= highest.current) return;
    highest.current = level;
    const joined = unlocks.find((it) => it.level === level);
    toast.success(`${t.level} ${level}${joined ? ` · ${t.joined}: ${t[joined.id]}` : ''}`);
  }, [level, t]);
  return (
    <section aria-label={t.garden} className="overflow-hidden rounded-2xl border bg-card text-sm">
      <Scene plants={plantsOf(book, today)} level={level} className="h-32 @3xl:h-44" />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3 px-4">
        <strong>
          {t.level} {number(level)}
        </strong>
        <div className="min-w-32 flex-1">
          <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-dynamic-green" style={{ width: `${part * 100}%` }} />
          </div>
        </div>
        <span className="text-muted-foreground tabular-nums">
          {number(points)} {t.points} · {number(next - points)} {t.toLevel} {number(level + 1)}
        </span>
        <Button size="sm" variant="ghost" aria-haspopup="dialog" onClick={() => show(true)}>
          <Sprout aria-hidden="true" />
          {t.aboutGarden}
        </Button>
      </div>
      {open && (
        <HabitDialog
          title={t.garden}
          description={t.gardenHint}
          close={() => show(false)}
        >
          <ul className="list-disc space-y-1 pl-5">
            <li>
              {t.perDay}: {DAY_POINTS} {t.points}
            </li>
            <li>
              {t.perWeek}: {WEEK_POINTS} {t.points}
            </li>
            <li>{t.once}</li>
          </ul>
          <div>
            <h3 className="mb-2 font-medium">{t.unlocks}</h3>
            <ul className="grid gap-2 sm:grid-cols-2">
              {unlocks.map((it) => {
                const has = it.level <= level;
                const Icon = has ? Check : Lock;
                return (
                  <li key={it.id} className="flex items-center gap-2 rounded-xl border px-3 py-2">
                    <Icon aria-hidden="true" className={`size-4 ${has ? 'text-dynamic-green' : 'text-muted-foreground'}`} />
                    <span className="flex-1">{t[it.id]}</span>
                    <span className="text-muted-foreground text-xs">
                      {has ? t.here : `${t.level} ${it.level}`}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </HabitDialog>
      )}
    </section>
  );
}
