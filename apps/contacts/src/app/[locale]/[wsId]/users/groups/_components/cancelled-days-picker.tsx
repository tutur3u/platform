'use client';

import type { WorkspaceUserGroupSessionMutationResponse } from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { useState } from 'react';

type Day = NonNullable<
  WorkspaceUserGroupSessionMutationResponse['cancelledDays']
>['restorable'][number];

/**
 * Cancelled days with a tick box each. Nothing is ticked at first, so a holiday only
 * comes back when staff tick it. The toast shows it outside the page, so it gets its
 * texts from there.
 */
export function CancelledDaysPicker({
  days,
  formatDate,
  onRestore,
  texts,
}: {
  days: Day[];
  formatDate: (date: string) => string;
  onRestore: (days: Day[]) => Promise<void>;
  texts: { intro: string; restore: string; selectAll: string };
}) {
  const [ticked, setTicked] = useState<string[]>([]);
  const [isRestoring, setIsRestoring] = useState(false);
  const areAllTicked = ticked.length === days.length;

  return (
    <div className="space-y-2">
      <p>{texts.intro}</p>
      {days.length > 1 && (
        <label className="flex items-center gap-2 text-xs">
          <Checkbox
            checked={areAllTicked || (ticked.length > 0 && 'indeterminate')}
            disabled={isRestoring}
            onCheckedChange={() =>
              setTicked(areAllTicked ? [] : days.map(({ id }) => id))
            }
          />
          {texts.selectAll}
        </label>
      )}
      <div className="max-h-40 touch-pan-y space-y-2 overflow-y-auto py-1">
        {days.map(({ date, id }) => (
          <label className="flex items-center gap-2 text-xs" key={id}>
            <Checkbox
              checked={ticked.includes(id)}
              disabled={isRestoring}
              onCheckedChange={(checked) =>
                setTicked((current) =>
                  checked
                    ? [...current, id]
                    : current.filter((other) => other !== id)
                )
              }
            />
            {formatDate(date)}
          </label>
        ))}
      </div>
      <Button
        disabled={ticked.length === 0 || isRestoring}
        onClick={async () => {
          setIsRestoring(true);
          await onRestore(days.filter(({ id }) => ticked.includes(id)));
          setIsRestoring(false);
        }}
        size="xs"
        type="button"
      >
        {texts.restore}
      </Button>
    </div>
  );
}
