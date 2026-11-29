import { Button } from '@tuturuuu/ui/button';
import { type Ref, useId } from 'react';
import { fill, type StudioCopy } from './surface-copy.ts';

/** Optimistic-revision conflict: the newer draft must load before editing. */
export function StudioConflictBanner({
  copy,
  revision,
  onLoadLatest,
  actionRef,
}: {
  copy: StudioCopy;
  revision: number;
  onLoadLatest: () => void;
  actionRef?: Ref<HTMLButtonElement>;
}) {
  const messageId = useId();
  return (
    <div
      role="alert"
      className="space-y-2 rounded-lg border border-warning/30 bg-warning/10 p-3"
    >
      <p id={messageId} className="text-sm">
        {fill(copy.stale, { revision })}
      </p>
      <Button
        ref={actionRef}
        type="button"
        size="sm"
        variant="outline"
        aria-describedby={messageId}
        onClick={onLoadLatest}
      >
        {copy.loadLatest}
      </Button>
    </div>
  );
}
