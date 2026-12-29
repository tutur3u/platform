import { Button } from '@tuturuuu/ui/button';
import type { Notices } from '../lib/use-notices';

const box =
  'flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm';

/** What became of the last change, and below it what can still be undone. */
export function ChangeNotice<Undo>({
  notices: { notice, last },
  label,
  isBusy,
  onUndo,
}: {
  notices: Pick<Notices<Undo>, 'notice' | 'last'>;
  label: string;
  isBusy: boolean;
  onUndo: (undo: Undo) => void;
}) {
  return (
    <>
      {notice && (
        <div role={notice.isProblem ? 'alert' : 'status'} className={box}>
          <span className={notice.isProblem ? 'text-destructive' : undefined}>
            {notice.text}
          </span>
        </div>
      )}
      {last && (
        <div role="status" className={box}>
          <span>{last.text}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={isBusy}
            onClick={() => onUndo(last.undo)}
          >
            {label}
          </Button>
        </div>
      )}
    </>
  );
}
