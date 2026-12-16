'use client';

import type { TimelineLane } from '@tuturuuu/internal-api/infrastructure';
import { Button } from '@tuturuuu/ui/button';
import { useIsMobile } from '@tuturuuu/ui/hooks/use-mobile';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { shortSha } from '../feed-filters';
import { DeployLaneRow } from './deploy-lane-row';
import { isIdleLane, laneAttention, sortLanes } from './timeline-model';

const SHOW_ALL_KEY = 'deployments.timeline.show-all-lanes';

function readShowAll() {
  try {
    return window.localStorage.getItem(SHOW_ALL_KEY) === '1';
  } catch {
    return false;
  }
}

function writeShowAll(value: boolean) {
  try {
    window.localStorage.setItem(SHOW_ALL_KEY, value ? '1' : '0');
  } catch {
    // Private windows and blocked storage keep the default.
  }
}

/**
 * One row per production lane, most urgent first. Idle lanes fold into
 * compact chips unless the viewer asks to see every lane; a chip filters the
 * history to that app.
 */
export function NowStrip({
  lanes,
  onPickApp,
}: {
  lanes: TimelineLane[];
  onPickApp: (app: string) => void;
}) {
  const t = useTranslations('deployments.timeline');
  const mobile = useIsMobile();
  const [showAll, setShowAll] = useState(readShowAll);
  // Viewer toggles survive live updates; untouched lanes follow their state.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const sorted = sortLanes(lanes);
  const active = sorted.filter((lane) => !isIdleLane(lane));
  const idle = sorted.filter(isIdleLane);
  const rows = showAll ? sorted : active;
  const chips = showAll ? [] : idle;

  return (
    <section aria-labelledby="timeline-now" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="timeline-now" className="font-semibold text-lg">
          {t('now.title')}
        </h2>
        {idle.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={showAll}
            onClick={() => {
              writeShowAll(!showAll);
              setShowAll(!showAll);
            }}
          >
            {showAll ? t('now.hide_idle') : t('now.show_all')}
          </Button>
        )}
      </div>
      {rows.length === 0 && chips.length === 0 && (
        <p className="text-muted-foreground text-sm">{t('now.no_lanes')}</p>
      )}
      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((lane) => (
            <DeployLaneRow
              key={lane.app}
              lane={lane}
              mobile={mobile}
              open={toggled[lane.app] ?? laneAttention(lane) !== 'idle'}
              onOpenChange={(open) =>
                setToggled((current) => ({ ...current, [lane.app]: open }))
              }
            />
          ))}
        </ul>
      )}
      {chips.length > 0 && (
        <ul aria-label={t('now.idle_label')} className="flex flex-wrap gap-2">
          {chips.map((lane) => (
            <li key={lane.app}>
              <button
                type="button"
                onClick={() => onPickApp(lane.app)}
                className="inline-flex h-8 items-center gap-2 rounded-full border bg-secondary px-3 text-xs hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="font-medium">{lane.app}</span>
                <span className="font-mono text-muted-foreground">
                  {shortSha(lane.live?.sha ?? null) ?? t('lane.nothing_live')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
