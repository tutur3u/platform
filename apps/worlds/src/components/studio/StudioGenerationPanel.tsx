import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import type { World } from '@tuturuuu/worlds';
import { type FormEvent, useId, useState } from 'react';
import {
  type StudioAttachment,
  StudioAttachmentField,
} from './StudioAttachmentField.tsx';
import {
  canAfford,
  instructionLimit,
  type StudioCredits,
  type StudioGenerationState,
} from './studio-state.ts';
import { fill, type StudioCopy } from './surface-copy.ts';

export type StudioGenerationRequest = {
  instruction: string;
  attachment: StudioAttachment | null;
};

const failureKey = {
  provider: 'failedProvider',
  'invalid-output': 'failedOutput',
  'input-unavailable': 'failedInput',
  'attempt-expired': 'failedExpired',
  unavailable: 'failedUnavailable',
} as const satisfies Record<string, keyof StudioCopy>;

export function StudioGenerationPanel({
  copy,
  state,
  credits,
  disabled = false,
  onGenerate,
  onApplyPreview,
  onDiscardPreview,
}: {
  copy: StudioCopy;
  state: StudioGenerationState;
  credits?: StudioCredits | null;
  disabled?: boolean;
  onGenerate: (request: StudioGenerationRequest) => void;
  onApplyPreview: () => void;
  onDiscardPreview: () => void;
}) {
  const id = useId();
  const [instruction, setInstruction] = useState('');
  const [attachment, setAttachment] = useState<StudioAttachment | null>(null);
  const [missingPrompt, setMissingPrompt] = useState(false);
  const affordable = canAfford(credits);
  const busy = state.status === 'dispatching' || state.status === 'running';
  const tooLong = instruction.length > instructionLimit;
  const blocked = busy || disabled || tooLong || !affordable;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = instruction.trim();
    if (!text) {
      setMissingPrompt(true);
      return;
    }
    if (!blocked) onGenerate({ instruction: text, attachment });
  }

  const progress =
    state.status === 'dispatching'
      ? copy.dispatching
      : state.status === 'running'
        ? copy.running
        : state.status === 'cancelled'
          ? copy.cancelled
          : null;
  const problem = missingPrompt
    ? copy.promptRequired
    : tooLong
      ? fill(copy.promptTooLong, { max: instructionLimit })
      : state.status === 'failed'
        ? copy[failureKey[state.reason]]
        : state.status === 'insufficient-credits' || !affordable
          ? copy.creditsShort
          : null;

  return (
    <section aria-labelledby={`${id}-title`} className="space-y-4">
      <h2 id={`${id}-title`} className="font-semibold text-base tracking-tight">
        {copy.generationTitle}
      </h2>
      <form className="grid gap-3" onSubmit={submit} noValidate>
        <Label htmlFor={`${id}-prompt`}>{copy.promptLabel}</Label>
        <Textarea
          id={`${id}-prompt`}
          rows={4}
          value={instruction}
          placeholder={copy.promptPlaceholder}
          disabled={busy || disabled}
          aria-invalid={tooLong || missingPrompt || undefined}
          onChange={(event) => {
            setInstruction(event.target.value);
            setMissingPrompt(false);
          }}
        />
        <StudioAttachmentField
          copy={copy}
          value={attachment}
          disabled={busy || disabled}
          onChange={setAttachment}
        />
        {credits && (
          <p className="text-muted-foreground text-sm">
            {fill(copy.creditsCost, credits)}
          </p>
        )}
        {problem && (
          <p role="alert" className="text-destructive text-sm">
            {problem}
          </p>
        )}
        <Button
          type="submit"
          className="justify-self-start"
          disabled={blocked}
          aria-busy={busy || undefined}
        >
          {copy.generate}
        </Button>
        {progress && (
          <p role="status" className="text-muted-foreground text-sm">
            {progress}
          </p>
        )}
      </form>
      {state.status === 'preview' && (
        <StudioPreviewCard
          copy={copy}
          draft={state.draft}
          disabled={disabled}
          onApply={onApplyPreview}
          onDiscard={onDiscardPreview}
        />
      )}
    </section>
  );
}

function StudioPreviewCard({
  copy,
  draft,
  disabled,
  onApply,
  onDiscard,
}: {
  copy: StudioCopy;
  draft: World;
  disabled: boolean;
  onApply: () => void;
  onDiscard: () => void;
}) {
  return (
    <article className="space-y-3 rounded-lg border border-dynamic-orange/30 bg-dynamic-orange/10 p-4">
      <h3 className="font-medium text-sm">{copy.previewTitle}</h3>
      <p className="text-sm">
        {fill(copy.previewSummary, {
          objects: draft.objects.length,
          spawns: draft.spawns.length,
          width: draft.bounds.width,
          depth: draft.bounds.depth,
        })}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={disabled} onClick={onApply}>
          {copy.applyPreview}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDiscard}>
          {copy.discardPreview}
        </Button>
      </div>
    </article>
  );
}
