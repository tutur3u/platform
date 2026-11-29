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
        className="aspect-video w-full grid-cols-3 grid-rows-3"
        layout="tiles"
        onValueChange={(next) => isPlacement(next) && onChange(next)}
        type="single"
        value={value}
      >
        {MEET_JOIN_QR_PLACEMENTS.map((placement) => (
          <ToggleGroupItem
            key={placement}
            aria-label={t(LABEL[placement])}
            className={cn('size-full', {
              'col-start-1 row-start-1': placement === 'top-left',
              'col-start-3 row-start-1': placement === 'top-right',
              'col-start-2 row-start-2': placement === 'center',
              'col-start-1 row-start-3': placement === 'bottom-left',
              'col-start-3 row-start-3': placement === 'bottom-right',
            })}
            value={placement}
          >
            <QrCode className="size-4" />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
