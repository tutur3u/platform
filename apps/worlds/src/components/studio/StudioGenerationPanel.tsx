import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import type { World } from '@tuturuuu/worlds';
import { type FormEvent, useId, useRef, useState } from 'react';
import { useRestoreFocus } from '../shell/use-restore-focus.ts';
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
  invalid: 'failedInvalid',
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
  const heading = useRef<HTMLHeadingElement>(null);
  const prompt = useRef<HTMLTextAreaElement>(null);
  const generateButton = useRef<HTMLButtonElement>(null);
  const focusAfterGenerate = useRestoreFocus(
    state.status,
    !busy,
    () => generateButton.current
  );
  // Applying or discarding removes the preview card and its buttons.
  const focusAfterPreview = useRestoreFocus(
    state.status,
    state.status !== 'preview',
    () => heading.current
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = instruction.trim();
    if (!text) {
      setMissingPrompt(true);
      prompt.current?.focus();
      return;
    }
    if (blocked) return;
    focusAfterGenerate();
    onGenerate({ instruction: text, attachment });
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
      <h2
        ref={heading}
        id={`${id}-title`}
        tabIndex={-1}
        className="rounded-sm font-semibold text-base tracking-tight focus-visible:ring-2 focus-visible:ring-ring"
      >
        {copy.generationTitle}
      </h2>
      <form className="grid gap-3" onSubmit={submit} noValidate>
        <Label htmlFor={`${id}-prompt`}>{copy.promptLabel}</Label>
        <Textarea
          ref={prompt}
          id={`${id}-prompt`}
          aria-describedby={
            [credits && `${id}-credits`, problem && `${id}-problem`]
              .filter(Boolean)
              .join(' ') || undefined
          }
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
          <p id={`${id}-credits`} className="text-muted-foreground text-sm">
            {fill(copy.creditsCost, credits)}
          </p>
        )}
        {problem && (
          <p
            id={`${id}-problem`}
            role="alert"
            className="text-destructive text-sm"
          >
            {problem}
          </p>
        )}
        <Button
          ref={generateButton}
          type="submit"
          className="justify-self-start"
          disabled={blocked}
          aria-busy={busy || undefined}
        >
          {copy.generate}
        </Button>
        {/* Stays mounted; a ready preview is announced to screen readers. */}
        <p
          role="status"
          className={progress ? 'text-muted-foreground text-sm' : 'sr-only'}
        >
          {progress ?? (state.status === 'preview' ? copy.previewTitle : null)}
        </p>
      </form>
      {state.status === 'preview' && (
        <StudioPreviewCard
          copy={copy}
          draft={state.draft}
          disabled={disabled}
          onApply={() => {
            focusAfterPreview();
            onApplyPreview();
          }}
          onDiscard={() => {
            focusAfterPreview();
            onDiscardPreview();
          }}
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
  const titleId = useId();
  return (
    <article
      aria-labelledby={titleId}
      className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4"
    >
      <h3 id={titleId} className="font-medium text-sm">
        {copy.previewTitle}
      </h3>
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
