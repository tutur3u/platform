'use client';

import { ClipboardPaste, X } from '@tuturuuu/icons';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ToolAction } from '../../tool-ui';
import { type DeckCard, parseBulkCards } from './deck-model';

/**
 * Adds many cards at once from pasted lines in the form `front | back`.
 * Lines that do not parse are named instead of being guessed.
 */
export function FlashcardsBulkPaste({
  remaining,
  onAdd,
}: {
  /** How many more cards the deck can take. */
  remaining: number;
  onAdd: (cards: DeckCard[]) => void;
}) {
  const t = useTranslations('meet.call.live_activities.flashcards');
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const parsed = parseBulkCards(text);
  const adding = parsed.cards.slice(0, remaining);
  if (!open)
    return (
      <ToolAction
        icon={ClipboardPaste}
        label={t('bulk_paste')}
        disabled={remaining === 0}
        onClick={() => setOpen(true)}
      />
    );
  return (
    <div className="w-full space-y-1.5">
      <label htmlFor={id} className="sr-only">
        {t('bulk_paste_label')}
      </label>
      <Textarea
        id={id}
        autoFocus
        rows={4}
        value={text}
        placeholder={t('bulk_paste_placeholder')}
        onChange={(event) => setText(event.target.value)}
      />
      {parsed.invalidLines.length > 0 && (
        <p role="status" className="text-muted-foreground text-xs">
          {t('bulk_paste_invalid', {
            lines: parsed.invalidLines.join(', '),
          })}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <ToolAction
          icon={ClipboardPaste}
          variant="default"
          label={t('bulk_paste_add', { count: adding.length })}
          disabled={adding.length === 0}
          onClick={() => {
            onAdd(adding);
            setText('');
            setOpen(false);
          }}
        />
        <ToolAction
          icon={X}
          variant="ghost"
          label={t('bulk_paste_cancel')}
          onClick={() => {
            setText('');
            setOpen(false);
          }}
        />
      </div>
    </div>
  );
}
