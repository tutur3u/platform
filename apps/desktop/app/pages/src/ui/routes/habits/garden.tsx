import type { ReactNode } from 'react';
import {
  type Unlock,
  growth,
  levelOf,
  stageOf,
  unlocks,
} from '../../../../../src/shared/habit-garden';
import { isArchived, isReached } from '../../../../../src/shared/habit-plan';
import { type Book, totals } from '../../../../../src/shared/habits';
import { useI18n } from '../../i18n';
import { wordsFor } from './amounts';

const colors = [
  'text-dynamic-blue',
  'text-dynamic-orange',
  'text-dynamic-pink',
  'text-dynamic-purple',
  'text-dynamic-indigo',
  'text-dynamic-red',
] as const;
const usual: Record<string, number> = { water: 0, meals: 1, pushups: 5, focus: 3, sleep: 4, mood: 2 };
/** More plants than this would hide each other. */
const ROOM = 12;
const lifts = [0, 9, 3, 12, 5, 8];

/** `today` is a plant whose goal was reached today. */
export type Plant = { id: string; stage: number; color: string; today: boolean };

/** One plant for each habit, as far as there is room, those in use first. It grows with the days on which the goal was reached. */
export function plantsOf(book: Book, day: string): Plant[] {
  const first = book.habits.filter((habit) => !isArchived(habit));
  const chosen = new Set([...first, ...book.habits.filter(isArchived)].slice(0, ROOM));
  return book.habits.flatMap((habit, index) => {
    if (!chosen.has(habit)) return [];
    const days = totals(book, habit.id);
    const reached = [...days].filter(([date, value]) => isReached(habit, date, value)).length;
    return {
      id: habit.id,
      stage: stageOf(reached),
      color: colors[usual[habit.id] ?? index % colors.length] ?? colors[0],
      today: isReached(habit, day, days.get(day) ?? 0),
    };
  });
}

/** Home knows only the points, so its plants grow with those. */
const plantsFrom = (points: number): Plant[] =>
  colors.map((color, index) => ({
    id: color,
    color,
    stage: Math.max(0, Math.min(growth.length - 1, Math.ceil((points - index * 10) / 60))),
    today: false,
  }));

function Flower({ stage, today, color }: Plant) {
  const height = [0, 10, 24, 38, 50, 62][stage] ?? 0;
  const size = stage < 3 ? 0 : [0, 0, 0, 0.55, 0.85, 1.15][stage];
  return (
    <>
      <ellipse rx="13" ry="3.5" className="text-dynamic-green" fill="currentColor" opacity=".3" />
      {stage === 0 && <circle cy="-2" r="2.5" className="text-muted-foreground" fill="currentColor" />}
      {stage > 0 && (
        <g className="text-dynamic-green" fill="currentColor">
          <path d={`M0 0Q-3 ${-height / 2} 0 ${-height}`} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
          <path d={`M0 ${-height * 0.35}q-13 1-14-10 12-1 14 10`} />
          {stage > 1 && <path d={`M0 ${-height * 0.5}q0-12 13-13-1 12-13 13`} />}
          {stage > 3 && <path d={`M0 ${-height * 0.7}q-9 0-10-8 9 0 10 8`} />}
        </g>
      )}
      {!!size && (
        <g transform={`translate(0 ${-height}) scale(${size})`}>
          <g className={color} fill="currentColor">
            {(stage === 3 ? [-24, 0, 24] : [0, 60, 120, 180, 240, 300]).map((angle) => (
              <ellipse key={angle} transform={`rotate(${angle})`} cy="-9" rx="6" ry="9" />
            ))}
          </g>
          {stage > 3 && <circle r="5.5" className="text-dynamic-yellow" fill="currentColor" />}
        </g>
      )}
      {today && stage > 0 && (
        <g className="text-dynamic-yellow" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d={`M-17 ${-height - 8}v-7M-20.500 ${-height - 11.5}h7M17 ${-height - 16}v-5M14.500 ${-height - 18.500}h5`} />
        </g>
      )}
    </>
  );
}

/** Each part stands where the plants leave room for it. */
const parts: Record<Unlock, ReactNode> = {
  path: (
    <g className="text-muted-foreground" fill="currentColor" opacity=".35">
      <ellipse cx="352" cy="172" rx="22" ry="5" />
      <ellipse cx="372" cy="160" rx="17" ry="4" />
      <ellipse cx="360" cy="149" rx="13" ry="3.500" />
      <ellipse cx="374" cy="140" rx="10" ry="2.500" />
    </g>
  ),
  pond: (
    <g className="text-dynamic-blue" fill="currentColor">
      <ellipse cx="596" cy="158" rx="70" ry="13" opacity=".3" />
      <path d="M560 156h26M598 162h34" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity=".6" />
    </g>
  ),
  tree: (
    <g>
      <path d="M92 142q4-28 0-52" fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round" className="text-dynamic-orange" opacity=".7" />
      <g className="text-dynamic-green" fill="currentColor">
        <circle cx="92" cy="62" r="30" opacity=".75" />
        <circle cx="68" cy="78" r="20" opacity=".75" />
        <circle cx="117" cy="77" r="21" opacity=".75" />
      </g>
    </g>
  ),
  bird: (
    <g className="text-dynamic-red" fill="currentColor">
      <path d="M112 44q-2-13 11-14 9 0 10 8l5 2-5 2q-1 9-12 9l-14 5z" />
      <circle cx="126" cy="36" r="1.500" className="text-background" fill="currentColor" />
    </g>
  ),
  bench: (
    <g className="text-dynamic-orange" stroke="currentColor" strokeWidth="4" strokeLinecap="round" opacity=".85">
      <path d="M486 118h54M486 127h54M482 139h62M490 139v14M536 139v14" />
    </g>
  ),
  butterflies: (
    <g fill="currentColor">
      <path className="text-dynamic-pink" d="M232 52q-13-14-13 1 0 8 13 3 13 5 13-3 0-15-13-1" />
      <path className="text-dynamic-purple" d="M452 38q-10-11-10 1 0 6 10 2 10 4 10-2 0-12-10-1" />
    </g>
  ),
  lanterns: (
    <g>
      <path d="M170 20q180 44 380 0" fill="none" stroke="currentColor" strokeWidth="1.500" className="text-muted-foreground" />
      <g className="text-dynamic-yellow" fill="currentColor">
        <circle cx="240" cy="38" r="6" />
        <circle cx="310" cy="46" r="6" />
        <circle cx="400" cy="46" r="6" />
        <circle cx="475" cy="38" r="6" />
      </g>
    </g>
  ),
};

/** A still picture: nothing moves, so it asks for nothing while you work. */
export function Scene({
  plants,
  level,
  className,
}: {
  plants: readonly Plant[];
  level: number;
  className?: string;
}) {
  const t = wordsFor(useI18n().language);
  const has = unlocks.filter((it) => it.level <= level);
  const blooming = plants.filter(({ stage }) => stage > 3).length;
  const label = [
    `${t.garden}: ${t.plants} ${plants.length}, ${t.blooming} ${blooming}`,
    ...has.map(({ id }) => t[id]),
  ].join('. ');
  const gap = 460 / Math.max(1, plants.length);
  const first = 140 + gap / 2;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox="-180 0 1080 180"
      preserveAspectRatio="xMidYMax slice"
      className={`block w-full ${className ?? ''}`}
    >
      <rect x="-180" width="1080" height="180" className="text-dynamic-blue" fill="currentColor" opacity=".07" />
      <circle cx="700" cy="36" r="16" className="text-dynamic-yellow" fill="currentColor" opacity=".45" />
      <g className="text-dynamic-green" fill="currentColor">
        <path opacity=".12" d="M-180 112Q-60 136 60 112T300 116 720 100Q820 92 900 112V180H-180Z" />
        <path opacity=".18" d="M-180 134Q-90 146 0 140Q190 120 380 138T720 130Q820 128 900 140V180H-180Z" />
      </g>
      {has.map(({ id }) => (
        <g key={id}>{parts[id]}</g>
      ))}
      {plants.map((plant, index) => (
        <g key={plant.id} transform={`translate(${first + index * gap} ${160 - (lifts[index % lifts.length] ?? 0)})`}>
          <Flower {...plant} />
        </g>
      ))}
    </svg>
  );
}

/** The garden on Home. */
export function Garden({ xp }: { xp: number }) {
  const { language } = useI18n();
  const t = wordsFor(language);
  return (
    <section aria-label={t.garden} className="overflow-hidden rounded-lg">
      <Scene plants={plantsFrom(xp)} level={levelOf(xp)} className="h-32" />
      <p className="flex flex-wrap justify-between gap-2 pt-3 text-sm">
        <span className="font-semibold">
          {t.level} {levelOf(xp)}
        </span>
        <span className="tabular-nums">
          {xp.toLocaleString(language)} {t.points}
        </span>
      </p>
    </section>
  );
}
