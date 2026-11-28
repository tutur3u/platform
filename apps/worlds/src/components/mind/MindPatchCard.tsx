import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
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

  return (
    <article
      aria-busy={applying || undefined}
      className="space-y-3 rounded-lg border border-dynamic-purple/30 border-dashed bg-background p-3"
    >
      <p className="text-sm">{patch.summary}</p>
      <p className="text-muted-foreground text-xs">
        +{patch.additions} {copy.additions} · −{patch.removals} {copy.removals}
      </p>
      {patch.state === 'failed' && (
        <p role="alert" className="text-destructive text-xs">
          {copy.patchFailed}
        </p>
      )}
      {patch.state === 'applied' && (
        <Badge variant="success">{copy.patchApplied}</Badge>
      )}
      {patch.state === 'discarded' && (
        <Badge variant="secondary">{copy.patchDiscarded}</Badge>
      )}
      {(reviewable || applying) && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={applying}
            onClick={() => onApply(patch.id)}
          >
            {applying ? copy.applying : copy.apply}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={applying}
            onClick={() => onDiscard(patch.id)}
          >
            {copy.discard}
          </Button>
        </div>
      )}
    </article>
  );
}
