import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { instrumentsUrl } from './api';
import { useCentsRefusal } from './whole-amounts';

/** The id of every entry that went out without a reply, by what it says. */
const unanswered = new Map<string, string>();

/** Refusals of the server that the page has its own words for. */
const KNOWN_CODES = ['price_paid_uneven', 'tier_required'] as const;

/** The server's answer when the id belongs to an entry with other details. */
const ID_IS_TAKEN = 'Idempotency key conflict';

/** The start of its answer when rates are already saved for these days. */
const RATES_OVERLAP = 'Rate table effective date range overlaps';

/**
 * Saves what a form adds, and holds the reason when it is not saved.
 *
 * The id of the entry stays the same for as long as the form is open. After a
 * lost reply the same entry keeps its id in a form opened later too, so the
 * server cannot record it twice. Only an answer that the id is taken changes it.
 */
export function useEntryForm({
  onClose,
  onSaved,
  path,
  wsId,
}: {
  onClose: () => void;
  onSaved: () => Promise<void>;
  path: string;
  wsId: string;
}) {
  const t = useTranslations('finance-instruments');
  const centsRefusal = useCentsRefusal();
  const [formId, setFormId] = useState(() => crypto.randomUUID());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Whether the entry is saved and the form is done. */
  async function send(payload: Record<string, unknown>): Promise<boolean> {
    const entry = JSON.stringify([wsId, path, payload]);
    const id = unanswered.get(entry) ?? formId;
    const reply = await fetch(instrumentsUrl(wsId, path), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, ...payload }),
    }).catch(() => null);
    const body = await reply?.json().catch(() => null);

    // A failure of the server says nothing certain about the entry either.
    if (!reply || reply.status >= 500) {
      unanswered.set(entry, id);
      setError(t('errors.reply_lost'));
      // The fresh list shows whether it was saved.
      await onSaved();
      return false;
    }
    if (reply.status === 409 && body?.message === ID_IS_TAKEN) {
      // The entry sent before this one was saved. This one was not, and is new.
      unanswered.delete(entry);
      setFormId(crypto.randomUUID());
      setError(t('errors.idempotency_conflict'));
      await onSaved();
      return false;
    }
    if (!reply.ok) {
      const known = KNOWN_CODES.find((code) => code === body?.code);
      setError(
        centsRefusal(body) ??
          (known && t(`errors.${known}`)) ??
          (body?.message?.startsWith(RATES_OVERLAP)
            ? t('errors.rates_overlap')
            : undefined) ??
          body?.message ??
          t('errors.action_failed')
      );
      return false;
    }
    // The id is settled now, for whatever was sent with it before.
    for (const [text, used] of unanswered) {
      if (used === id) unanswered.delete(text);
    }
    // A new record is answered with 201, one that was there before with 200.
    const isRepeat = id !== formId && reply.status === 200;
    if (isRepeat) setError(t('errors.saved_earlier'));
    else onClose();
    await onSaved();
    return !isRepeat;
  }

  return {
    error,
    save: async (payload: Record<string, unknown>) => {
      setSubmitting(true);
      setError(null);
      const isSaved = await send(payload);
      setSubmitting(false);
      return isSaved;
    },
    setError,
    submitting,
  };
}
