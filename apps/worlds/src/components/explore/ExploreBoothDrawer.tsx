import { Button } from '@tuturuuu/ui/button';
import type { Point } from '@tuturuuu/worlds';
import { useEffect, useRef } from 'react';
import type { WorldsLocale, WorldsTranslator } from '../../i18n/messages.ts';
import { CloseIcon } from '../shell/icons.tsx';
import { distanceBetween, type HallBooth } from './explore-model.ts';

type ExploreBoothDrawerProps = {
  t: WorldsTranslator;
  locale: WorldsLocale;
  booth: HallBooth;
  /** The player's position, when in a room, to show the distance. */
  self?: Point;
  /** Moves focus to the panel title, for selections the viewer just made. */
  autoFocus?: boolean;
  onClose: () => void;
};

/** A non-modal detail panel: the map stays usable while it is open. */
export function ExploreBoothDrawer({
  t,
  locale,
  booth,
  self,
  autoFocus = true,
  onClose,
}: ExploreBoothDrawerProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (autoFocus) heading.current?.focus();
  }, [autoFocus, booth.id]);

  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const { object, bounds } = booth;
  const width = bounds.max.x - bounds.min.x;
  const depth = bounds.max.z - bounds.min.z;
  const rows = [
    [
      t('explore.drawer.position'),
      t('explore.drawer.position_value', {
        x: number.format(object.x),
        z: number.format(object.z),
      }),
    ],
    [
      t('explore.drawer.size'),
      t('explore.drawer.size_value', {
        width: number.format(width),
        depth: number.format(depth),
      }),
    ],
    [
      t('explore.drawer.area'),
      t('explore.drawer.area_value', { area: number.format(width * depth) }),
    ],
    [
      t('explore.drawer.heading'),
      t('explore.drawer.heading_value', { degrees: object.heading }),
    ],
    [
      t('explore.drawer.elevation'),
      t('explore.drawer.elevation_value', {
        elevation: number.format(object.elevation),
      }),
    ],
    ...(self
      ? [
          [
            t('explore.drawer.distance'),
            t('explore.drawer.distance_value', {
              distance: number.format(distanceBetween(self, object)),
            }),
          ],
        ]
      : []),
  ];

  return (
    <section
      aria-labelledby="explore-booth-title"
      data-testid="explore-booth-drawer"
      data-booth-id={booth.id}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
      className="space-y-3 rounded-lg border border-border bg-card p-4 text-card-foreground shadow-elevation-1"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1">
          <h2
            id="explore-booth-title"
            ref={heading}
            tabIndex={-1}
            className="rounded-sm font-semibold text-base tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t('explore.booth', { number: booth.number })}
          </h2>
          <p className="text-muted-foreground text-sm">
            {t('explore.drawer.description')}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={onClose}
        >
          <CloseIcon />
        </Button>
      </div>
      <dl className="divide-y divide-border text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 py-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
