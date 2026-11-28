'use client';

import { Loader2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import type { World } from '@tuturuuu/worlds';
import { useTranslations } from 'next-intl';
import { type FormEvent, useId, useRef, useState } from 'react';
import {
  type GenerationAttachment,
  type GenerationFailure,
  type GenerationState,
  instructionLimit,
  requestGeneration,
} from './generation-request';
import { WorldGenerationAttachment } from './world-generation-attachment';

const failureKeys = {
  invalid: 'failed_invalid',
  'invalid-output': 'failed_invalid_output',
  'credits-unavailable': 'failed_credits',
  duplicate: 'failed_duplicate',
  'rate-limited': 'failed_rate_limited',
  forbidden: 'failed_forbidden',
  unavailable: 'failed_unavailable',
} as const satisfies Record<GenerationFailure, string>;

export function WorldGenerationPanel({
  wsId,
  reviewing,
  onReview,
  onDiscard,
}: {
  wsId: string;
  reviewing: boolean;
  onReview: (world: World) => void;
  onDiscard: () => void;
}) {
  const t = useTranslations('worlds.generation');
  const id = useId();
  // One world id per studio session scopes the server's idempotency key.
  const [worldId] = useState(() => crypto.randomUUID());
  const [instruction, setInstruction] = useState('');
  const [attachment, setAttachment] = useState<GenerationAttachment | null>(
    null
  );
  const [missingPrompt, setMissingPrompt] = useState(false);
  const [state, setState] = useState<GenerationState>({ kind: 'idle' });
  const inFlight = useRef(false);
  const busy = state.kind === 'generating';
  const tooLong = instruction.trim().length > instructionLimit;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = instruction.trim();
    if (!text) {
      setMissingPrompt(true);
      return;
    }
    if (tooLong || inFlight.current) return;
    inFlight.current = true;
    onDiscard();
    setState({ kind: 'generating' });
    try {
      setState(await requestGeneration(wsId, worldId, text, attachment));
    } finally {
      inFlight.current = false;
    }
  }

  function discard() {
    setState({ kind: 'idle' });
    onDiscard();
  }

  const problem = missingPrompt
    ? t('prompt_required')
    : tooLong
      ? t('prompt_too_long', { max: instructionLimit })
      : state.kind === 'failed'
        ? t(failureKeys[state.reason])
        : null;

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-4 rounded-lg border border-border bg-card p-4 sm:p-6"
    >
      <h2 id={`${id}-title`} className="font-semibold">
        {t('title')}
      </h2>
      <form className="grid gap-3" onSubmit={submit} noValidate>
        <Label htmlFor={`${id}-prompt`}>{t('prompt')}</Label>
        <Textarea
          id={`${id}-prompt`}
          rows={4}
          value={instruction}
          placeholder={t('prompt_placeholder')}
          disabled={busy}
          aria-invalid={tooLong || missingPrompt || undefined}
          aria-describedby={`${id}-note`}
          onChange={(event) => {
            setInstruction(event.target.value);
            setMissingPrompt(false);
          }}
        />
        <WorldGenerationAttachment
          value={attachment}
          disabled={busy}
          onChange={setAttachment}
        />
        <p id={`${id}-note`} className="text-muted-foreground text-xs">
          {t('credits_note')}
        </p>
        {problem && (
          <p role="alert" className="text-destructive text-sm">
            {problem}
          </p>
        )}
        <Button
          type="submit"
          className="justify-self-start"
          disabled={busy || tooLong}
          aria-busy={busy || undefined}
        >
          {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
          {t('generate')}
        </Button>
        <p role="status" className="sr-only">
          {busy ? t('generating') : state.kind === 'ready' ? t('ready') : null}
        </p>
      </form>
      {state.kind === 'ready' && (
        <GenerationPreview
          world={state.world}
          reviewing={reviewing}
          onReview={() => onReview(state.world)}
          onDiscard={discard}
        />
      )}
    </section>
  );
}

function GenerationPreview({
  world,
  reviewing,
  onReview,
  onDiscard,
}: {
  world: World;
  reviewing: boolean;
  onReview: () => void;
  onDiscard: () => void;
}) {
  const t = useTranslations('worlds.generation');
  const count = (kind: World['objects'][number]['kind']) =>
    world.objects.filter((object) => object.kind === kind).length;
  return (
    <article
      aria-label={t('preview_title')}
      className="space-y-3 rounded-lg border border-dynamic-orange/30 bg-dynamic-orange/10 p-4"
    >
      <h3 className="font-medium text-sm">{t('preview_title')}</h3>
      <p className="text-sm">
        {t('preview_summary', {
          booths: count('booth'),
          platforms: count('platform'),
          fixtures: count('fixture'),
          spawns: world.spawns.length,
          width: world.bounds.width,
          depth: world.bounds.depth,
        })}
      </p>
      <p className="text-muted-foreground text-xs">{t('preview_unsaved')}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={reviewing} onClick={onReview}>
          {t('review')}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDiscard}>
          {t('discard')}
        </Button>
      </div>
    </article>
  );
}
