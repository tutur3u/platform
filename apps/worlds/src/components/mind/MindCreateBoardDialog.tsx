import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { type FormEvent, useId, useState } from 'react';
import type { MindCopy } from './surface-copy.ts';

export type CreateBoardInput = { title: string; description: string };

type CreateState = 'idle' | 'submitting' | 'invalid' | 'failed';

export function MindCreateBoardForm({
  copy,
  onCreate,
  onCancel,
}: {
  copy: MindCopy;
  /** Resolves once the board exists; rejects to show a retryable error. */
  onCreate: (input: CreateBoardInput) => Promise<void>;
  onCancel: () => void;
}) {
  const id = useId();
  const [state, setState] = useState<CreateState>('idle');
  const submitting = state === 'submitting';

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const form = new FormData(event.currentTarget);
    const title = String(form.get('title') ?? '').trim();
    const description = String(form.get('description') ?? '').trim();
    if (!title) {
      setState('invalid');
      return;
    }
    setState('submitting');
    try {
      await onCreate({ title, description });
      setState('idle');
    } catch {
      setState('failed');
    }
  }

  const message =
    state === 'invalid'
      ? copy.titleRequired
      : state === 'failed'
        ? copy.createFailed
        : null;

  return (
    <form className="grid gap-4" onSubmit={handleSubmit} noValidate>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-title`}>{copy.titleLabel}</Label>
        <Input
          id={`${id}-title`}
          name="title"
          maxLength={200}
          placeholder={copy.titlePlaceholder}
          aria-invalid={state === 'invalid' || undefined}
          aria-describedby={message ? `${id}-status` : undefined}
          disabled={submitting}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${id}-description`}>{copy.descriptionLabel}</Label>
        <Textarea
          id={`${id}-description`}
          name="description"
          maxLength={2000}
          rows={3}
          placeholder={copy.descriptionPlaceholder}
          disabled={submitting}
        />
      </div>
      {message && (
        <p
          id={`${id}-status`}
          role="alert"
          className="text-destructive text-sm"
        >
          {message}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {copy.cancel}
        </Button>
        <Button type="submit" disabled={submitting} aria-busy={submitting}>
          {submitting ? copy.creating : copy.create}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function MindCreateBoardDialog({
  copy,
  open,
  onOpenChange,
  onCreate,
}: {
  copy: MindCopy;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (input: CreateBoardInput) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.createTitle}</DialogTitle>
          <DialogDescription>{copy.createDescription}</DialogDescription>
        </DialogHeader>
        <MindCreateBoardForm
          copy={copy}
          onCancel={() => onOpenChange(false)}
          onCreate={async (input) => {
            await onCreate(input);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
