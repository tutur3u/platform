import { Button } from '@tuturuuu/ui/button';
import { fill, type StudioCopy } from './surface-copy.ts';

/** Optimistic-revision conflict: the newer draft must load before editing. */
export function StudioConflictBanner({
  copy,
  revision,
  onLoadLatest,
}: {
  copy: StudioCopy;
  revision: number;
  onLoadLatest: () => void;
}) {
  return (
    <div
      role="alert"
      className="space-y-2 rounded-lg border border-warning/30 bg-warning/10 p-3"
    >
      <p className="text-sm">{fill(copy.stale, { revision })}</p>
      <Button type="button" size="sm" variant="outline" onClick={onLoadLatest}>
        {copy.loadLatest}
      </Button>
    </div>
  );
}
