'use client';

import { QrCode } from '@tuturuuu/icons';
import {
  MEET_JOIN_QR_PLACEMENTS,
  type MeetJoinQrPlacement,
} from '@tuturuuu/realtime/meet';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useId } from 'react';

/** Each placement's cell on the miniature stage (a 3 by 3 grid). */
const CELL: Record<MeetJoinQrPlacement, string> = {
  'top-left': 'col-start-1 row-start-1',
  'top-right': 'col-start-3 row-start-1',
  center: 'col-start-2 row-start-2',
  'bottom-left': 'col-start-1 row-start-3',
  'bottom-right': 'col-start-3 row-start-3',
};

const LABEL = {
  'top-left': 'placement_top_left',
  'top-right': 'placement_top_right',
  center: 'placement_center',
  'bottom-left': 'placement_bottom_left',
  'bottom-right': 'placement_bottom_right',
} as const satisfies Record<MeetJoinQrPlacement, string>;

const isPlacement = (value: string): value is MeetJoinQrPlacement =>
  (MEET_JOIN_QR_PLACEMENTS as readonly string[]).includes(value);

/** Picks where the pinned QR sits, on a miniature of the stage. */
export function JoinQrPlacementPicker({
  value,
  onChange,
}: {
  value: MeetJoinQrPlacement;
  onChange: (next: MeetJoinQrPlacement) => void;
}) {
  const t = useTranslations('meet.call.join_qr');
  const labelId = useId();
  return (
    <div className="grid gap-2">
      <p className="font-medium text-sm" id={labelId}>
        {t('placement')}
      </p>
      <ToggleGroup
        aria-labelledby={labelId}
        className="grid aspect-video w-full grid-cols-3 grid-rows-3 gap-1 rounded-lg border bg-muted/40 p-1.5"
        onValueChange={(next) => isPlacement(next) && onChange(next)}
        type="single"
        value={value}
      >
        {MEET_JOIN_QR_PLACEMENTS.map((placement) => (
          <ToggleGroupItem
            key={placement}
            aria-label={t(LABEL[placement])}
            className={cn(
              'size-full rounded-md border border-transparent first:rounded-md last:rounded-md data-[state=on]:border-primary data-[state=on]:bg-primary/10 data-[state=on]:text-primary',
              CELL[placement]
            )}
            value={placement}
          >
            <QrCode className="size-4" />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
