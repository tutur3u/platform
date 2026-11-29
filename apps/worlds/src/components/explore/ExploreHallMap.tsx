import { objectBounds, type Point } from '@tuturuuu/worlds';
import { useEffect, useRef } from 'react';
import type { WorldsTranslator } from '../../i18n/messages.ts';
import { cx } from '../shell/class-names.ts';
import {
  HALL,
  HALL_BOOTHS,
  HALL_STAGES,
  type HallBooth,
  planBox,
  planPercent,
} from './explore-model.ts';

type ExploreHallMapProps = {
  t: WorldsTranslator;
  /** Booth ids that match the search, or null when no search is active. */
  matchedIds: ReadonlySet<string> | null;
  selectedId: string | null;
  onSelect: (booth: HallBooth) => void;
  self?: Point & { id: string };
  peers?: readonly (Point & { id: string })[];
};

export const boothButtonId = (id: string) => `explore-booth-${id}`;

function boothTone(selected: boolean, matched: boolean | null) {
  if (selected)
    return 'z-10 border-primary bg-primary text-primary-foreground shadow-elevation-1';
  if (matched === true)
    return 'border-primary bg-primary/15 text-foreground hover:bg-primary/25';
  if (matched === false)
    return 'border-border/50 bg-transparent text-muted-foreground hover:bg-accent';
  return 'border-border bg-card text-foreground hover:bg-accent';
}

export function ExploreHallMap({
  t,
  matchedIds,
  selectedId,
  onSelect,
  self,
  peers = [],
}: ExploreHallMapProps) {
  const { width, depth } = HALL.bounds;
  const scroller = useRef<HTMLElement>(null);
  const selfLeft = self ? planPercent(self).left : null;

  // Narrow screens scroll the plan sideways; keep the player in view without
  // moving the page.
  useEffect(() => {
    const box = scroller.current;
    if (!box || selfLeft === null || box.scrollWidth <= box.clientWidth) return;
    const x = (selfLeft / 100) * box.scrollWidth;
    const margin = 32;
    if (
      x < box.scrollLeft + margin ||
      x > box.scrollLeft + box.clientWidth - margin
    ) {
      box.scrollLeft = x - box.clientWidth / 2;
    }
  }, [selfLeft]);

  return (
    <section
      ref={scroller}
      aria-label={t('explore.map_label')}
      data-testid="explore-hall-map"
      className="w-full overflow-x-auto rounded-lg border border-border bg-muted/40"
    >
      {/* The minimum width keeps every booth target at least 24px. */}
      <div
        className="relative w-full min-w-140 overflow-hidden"
        style={{ aspectRatio: `${width} / ${depth}` }}
      >
        {HALL_STAGES.map((stage) => (
          <div
            key={stage.id}
            className="absolute flex items-center justify-center rounded-sm border border-border bg-secondary font-medium text-secondary-foreground text-xs"
            style={planBox(objectBounds(stage))}
          >
            <span className="[writing-mode:vertical-rl]">
              {t('explore.stage')}
            </span>
          </div>
        ))}
        <ul aria-label={t('explore.booths')} className="absolute inset-0">
          {HALL_BOOTHS.map((booth) => {
            const label = t('explore.booth', { number: booth.number });
            const selected = booth.id === selectedId;
            return (
              <li key={booth.id}>
                <button
                  id={boothButtonId(booth.id)}
                  type="button"
                  aria-label={label}
                  aria-pressed={selected}
                  title={label}
                  data-booth-id={booth.id}
                  data-match={
                    matchedIds ? String(matchedIds.has(booth.id)) : undefined
                  }
                  onClick={() => onSelect(booth)}
                  className={cx(
                    'absolute flex items-center justify-center rounded-sm border font-medium text-[10px] tabular-nums leading-none transition-colors focus-visible:z-20 focus-visible:ring-2 focus-visible:ring-ring sm:text-xs',
                    boothTone(
                      selected,
                      matchedIds ? matchedIds.has(booth.id) : null
                    )
                  )}
                  style={planBox(booth.bounds)}
                >
                  {booth.number}
                </button>
              </li>
            );
          })}
        </ul>
        {HALL.spawns.map((spawn) => {
          const { left, top } = planPercent(spawn);
          return (
            <span
              key={`${spawn.x}:${spawn.z}`}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary px-2 py-0.5 font-medium text-[10px] text-primary-foreground sm:text-xs"
              style={{ left: `${left}%`, top: `${top}%` }}
            >
              {t('explore.entrance')}
            </span>
          );
        })}
        {peers.map((peer) => {
          const { left, top } = planPercent(peer);
          return (
            <span
              key={peer.id}
              role="img"
              aria-label={t('explore.peer')}
              title={t('explore.peer')}
              data-marker="peer"
              className="pointer-events-none absolute z-20 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted-foreground ring-2 ring-background"
              style={{ left: `${left}%`, top: `${top}%` }}
            />
          );
        })}
        {self && (
          <span
            role="img"
            aria-label={t('explore.self')}
            title={t('explore.self')}
            data-marker="self"
            className="pointer-events-none absolute z-30 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-background ring-offset-1 ring-offset-primary"
            style={{
              left: `${planPercent(self).left}%`,
              top: `${planPercent(self).top}%`,
            }}
          />
        )}
      </div>
    </section>
  );
}
