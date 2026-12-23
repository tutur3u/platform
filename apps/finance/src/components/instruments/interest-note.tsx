'use client';

import { CircleAlert } from '@tuturuuu/icons';
import { useInstrumentFormat } from './use-instrument-format';

/** Stands under earnings that interest not entered here would lower. */
export function InterestNote({ recorded }: { recorded: number | undefined }) {
  const { t } = useInstrumentFormat();
  return (
    <p className="flex gap-2 text-sm">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning" />
      {t(
        recorded
          ? 'overview.interest_partly_missing'
          : 'overview.interest_missing'
      )}
    </p>
  );
}
