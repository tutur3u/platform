import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { type FormEvent, useId, useRef, useState } from 'react';
import { useRestoreFocus } from '../shell/use-restore-focus.ts';
import {
  accessStatusLabel,
  accessStatusVariant,
  type LabsAccessStatus,
  type LabsCopy,
  labsHref as defaultLabsHref,
  resolveLabsCopy,
  type SurfaceLocale,
} from './surface-copy.ts';

export type { LabsAccessStatus } from './surface-copy.ts';

export type WorldsLabsAccessRequestViewProps = {
  status: LabsAccessStatus;
  locale?: SurfaceLocale;
  copy?: Partial<LabsCopy>;
  /** Resolves once the request is stored; rejects to show a retryable error. */
  onSubmit: (note: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  labsHref?: string;
};

type Pending =
  | 'idle'
  | 'submitting'
  | 'refreshing'
  | 'failed'
  | 'refresh-failed';

export function WorldsLabsAccessRequestView({
  status,
  locale = 'en',
  copy: overrides,
  onSubmit,
  onRefresh,
  labsHref = defaultLabsHref,
}: WorldsLabsAccessRequestViewProps) {
  const copy = resolveLabsCopy(locale, overrides);
  const id = useId();
  const [pending, setPending] = useState<Pending>('idle');
  const busy = pending === 'submitting' || pending === 'refreshing';
  const canRequest = status === 'none' || status === 'rejected';
  const statusRow = useRef<HTMLDivElement>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  // Sending removes the form once stored; a failure keeps it for another try.
  const keepFocus = useRestoreFocus(
    pending,
    !busy,
    () => noteField.current ?? statusRow.current
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    keepFocus();
    const note = String(new FormData(event.currentTarget).get('note') ?? '');
    setPending('submitting');
    try {
      await onSubmit(note.trim());
      setPending('idle');
    } catch {
      setPending('failed');
    }
  }

  async function refresh() {
    if (busy) return;
    setPending('refreshing');
    try {
      await onRefresh();
      setPending('idle');
    } catch {
      setPending('refresh-failed');
    }
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="mx-auto w-full max-w-xl space-y-6"
    >
      <header className="space-y-2">
        <h1
          id={`${id}-title`}
          className="font-semibold text-2xl tracking-tight"
        >
          {copy.accessTitle}
        </h1>
        <p className="text-muted-foreground text-sm">
          {copy.accessDescription}
        </p>
      </header>
      <div className="space-y-4 rounded-lg border border-border bg-card p-4 sm:p-6">
        <div
          ref={statusRow}
          tabIndex={-1}
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Badge variant={accessStatusVariant[status]}>
            {copy[accessStatusLabel[status]]}
          </Badge>
          {status === 'approved' && (
            <span className="text-sm">{copy.accessApprovedHint}</span>
          )}
          {status === 'pending' && (
            <span className="text-muted-foreground text-sm">
              {copy.accessPendingHint}
            </span>
          )}
          {status === 'rejected' && (
            <span className="text-muted-foreground text-sm">
              {copy.accessRejectedHint}
            </span>
          )}
        </div>
        {canRequest && (
          <form className="grid gap-3" onSubmit={submit}>
            <Label htmlFor={`${id}-note`}>{copy.noteLabel}</Label>
            <Textarea
              ref={noteField}
              aria-describedby={
                pending === 'failed' ? `${id}-note-error` : undefined
              }
              id={`${id}-note`}
              name="note"
              rows={4}
              maxLength={2000}
              placeholder={copy.notePlaceholder}
              disabled={busy}
            />
            {pending === 'failed' && (
              <p
                id={`${id}-note-error`}
                role="alert"
                className="text-destructive text-sm"
              >
                {copy.requestFailed}
              </p>
            )}
            <Button
              type="submit"
              disabled={busy}
              aria-busy={pending === 'submitting' || undefined}
              className="justify-self-start"
            >
              {pending === 'submitting' ? copy.submitting : copy.submitRequest}
            </Button>
          </form>
        )}
        {pending === 'refresh-failed' && (
          <p role="alert" className="text-destructive text-sm">
            {copy.refreshFailed}
          </p>
        )}
        {status === 'pending' && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={refresh}
          >
            {pending === 'refreshing' ? copy.refreshing : copy.refresh}
          </Button>
        )}
        {status === 'approved' && (
          <Button asChild>
            <a href={labsHref}>{copy.openLabs}</a>
          </Button>
        )}
      </div>
    </section>
  );
}
