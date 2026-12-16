import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import {
  createWorldsTranslator,
  type WorldsLocale,
} from '../../i18n/messages.ts';
import { HALL, HALL_BOOTHS } from '../explore/explore-model.ts';
import { ArrowLeftIcon, ArrowRightIcon } from '../shell/icons.tsx';
import { withWorldsLocale, worldsSectionHref } from '../shell/paths.ts';

const { width, depth } = HALL.bounds;
const footprint = width + depth;
const drawingOrder = [...HALL_BOOTHS].sort(
  (a, b) => a.bounds.max.x + a.bounds.max.z - b.bounds.max.x - b.bounds.max.z
);

function HallModel({ selected }: { selected: number }) {
  return (
    <svg
      aria-hidden="true"
      viewBox={`-3 -5 ${footprint + 6} ${footprint / 2 + 10}`}
      className="w-full overflow-visible"
    >
      <g transform={`translate(${depth} 0) matrix(1 .5 -1 .5 0 0)`}>
        <rect
          width={width}
          height={depth}
          rx="1"
          className="fill-background stroke-border"
          strokeWidth=".25"
        />
        {drawingOrder.map(({ bounds: { min, max }, id, number }) => {
          const w = max.x - min.x;
          const d = max.z - min.z;
          const active = number === selected;
          const h = active ? 3 : 1;
          return (
            <g
              key={id}
              transform={`translate(${min.x} ${min.z})`}
              className={active ? 'text-primary' : 'text-muted-foreground'}
              fill="currentColor"
            >
              <path d={`M0 ${d} h${w} l-${h} -${h} h-${w} Z`} opacity=".55" />
              <path d={`M${w} 0 v${d} l-${h} -${h} v-${d} Z`} opacity=".8" />
              <rect
                x={-h}
                y={-h}
                width={w}
                height={d}
                opacity={active ? 1 : 0.3}
                className="stroke-background"
                strokeWidth=".12"
              />
            </g>
          );
        })}
      </g>
    </svg>
  );
}

export function FeaturedHall({ locale }: { locale: WorldsLocale }) {
  const t = createWorldsTranslator(locale);
  const [index, setIndex] = useState(0);
  const selected = HALL_BOOTHS[index];
  if (!selected) return null;
  const count = HALL_BOOTHS.length;
  const href = withWorldsLocale(worldsSectionHref('explore'), locale);
  return (
    <section
      aria-labelledby="featured-title"
      className="grid items-center gap-6 rounded-2xl border border-border bg-muted/30 p-5 sm:p-8 md:grid-cols-2 lg:p-12"
    >
      <div className="space-y-5">
        <p className="font-medium text-muted-foreground text-sm">
          {t('featured.kicker', { count })}
        </p>
        <h1
          id="featured-title"
          className="text-balance font-semibold text-4xl tracking-tight lg:text-6xl"
        >
          {t('featured.title')}
        </h1>
        <p className="max-w-sm text-pretty text-muted-foreground leading-relaxed">
          {t('featured.description')}
        </p>
        <Button asChild>
          <a href={href}>
            {t('featured.enter')}
            <ArrowRightIcon />
          </a>
        </Button>
      </div>
      <div className="grid min-w-0 gap-4">
        <HallModel selected={selected.number} />
        <div className="mx-auto flex items-center gap-2 rounded-full border border-border bg-background p-1 shadow-sm">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('featured.previous')}
            onClick={() => setIndex((i) => (i + count - 1) % count)}
          >
            <ArrowLeftIcon />
          </Button>
          <a
            href={`${href}&booth=${selected.number}`}
            className="min-w-24 rounded-md py-2 text-center font-medium text-sm tabular-nums hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            aria-live="polite"
          >
            {t('explore.booth', { number: selected.number })}
          </a>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('featured.next')}
            onClick={() => setIndex((i) => (i + 1) % count)}
          >
            <ArrowRightIcon />
          </Button>
        </div>
      </div>
    </section>
  );
}
