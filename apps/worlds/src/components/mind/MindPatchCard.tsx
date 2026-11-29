import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { useId, useRef } from 'react';
import { useRestoreFocus } from '../shell/use-restore-focus.ts';
import type { MindCopy } from './surface-copy.ts';

export type MindPatchProposal = {
  id: string;
  summary: string;
  additions: number;
  removals: number;
  state: 'pending' | 'applying' | 'applied' | 'discarded' | 'failed';
};

export function MindPatchCard({
  copy,
  patch,
  onApply,
  onDiscard,
}: {
  copy: MindCopy;
  patch: MindPatchProposal;
  onApply: (patchId: string) => void;
  onDiscard: (patchId: string) => void;
}) {
  const reviewable = patch.state === 'pending' || patch.state === 'failed';
  const applying = patch.state === 'applying';
  const summaryId = useId();
  const card = useRef<HTMLElement>(null);
  // Apply and Discard disable or remove themselves; keep focus on this card.
  const keepFocus = useRestoreFocus(patch.state, !applying, () => card.current);
  const outcome =
    patch.state === 'applied'
      ? copy.patchApplied
      : patch.state === 'discarded'
        ? copy.patchDiscarded
        : null;

  return (
    <article
      ref={card}
      tabIndex={-1}
      aria-labelledby={summaryId}
      aria-busy={applying || undefined}
      className="space-y-3 rounded-lg border border-border border-dashed bg-background p-3 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <p id={summaryId} className="break-words text-sm">
        {patch.summary}
      </p>
      <p className="text-muted-foreground text-xs">
        +{patch.additions} {copy.additions} · −{patch.removals} {copy.removals}
      </p>
      {patch.state === 'failed' && (
        <p role="alert" className="text-destructive text-xs">
          {copy.patchFailed}
        </p>
      )}
      {/* Stays mounted so the outcome is announced when it arrives. */}
      <p role="status" className={outcome ? undefined : 'sr-only'}>
        {outcome && (
          <Badge variant={patch.state === 'applied' ? 'success' : 'secondary'}>
            {outcome}
          </Badge>
        )}
      </p>
      {(reviewable || applying) && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={applying}
            onClick={() => {
              keepFocus();
              onApply(patch.id);
            }}
          >
            {applying ? copy.applying : copy.apply}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={applying}
            onClick={() => {
              keepFocus();
              onDiscard(patch.id);
            }}
          >
            {copy.discard}
          </Button>
        </div>
      )}
    </article>
  );
}
