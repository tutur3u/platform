import {
  messageLimit,
  recent,
  type Turn,
} from '../../../../../src/shared/val/conversation';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useEffect, useState, useRef } from 'react';
import type { ValCatalogue } from '../../../../../src/shared/val/actions';
import { errorFor, requestVal, valState } from '../../app/val-calls';
import { useI18n } from '../../i18n';
import { call, onClear } from '../../this-mac';

export function ValChoices({
  choose,
}: {
  choose: (model: string, round: number) => void;
}) {
  const { t } = useI18n();
  const { data } = useQuery({
    queryKey: ['chat-page', 'val-catalogue'],
    queryFn: () => valState<ValCatalogue>('val.catalogue'),
    retry: false,
    gcTime: 0,
  });
  if (!data?.ids.length) return null;
  return (
    <div role="group" aria-label={t('val.switch')} className="py-1">
      <p className="px-2 font-bold text-sm">{t('val.switch')}</p>
      <p className="px-2 text-muted-foreground text-xs">{t('val.one')}</p>
      {data.ids.map((model) => (
        <button
          key={model}
          type="button"
          className="min-h-9 w-full truncate rounded-md px-2 text-left text-sm hover:bg-accent"
          title={model}
          onClick={() => choose(model, data.round)}
        >
          {model}
        </button>
      ))}
    </div>
  );
}

export function transcriptAfter(turns: Turn[], pair: Turn) {
  const kept = recent([...turns, pair]);
  if (!kept.length) return { turns: [pair], warning: 'val.oversized' as const };
  return {
    turns: kept,
    warning: kept.length <= turns.length ? 'val.trimmed' : null,
  } as const;
}

/** Temporary Val turns, outside the saved conversation and its draft store. */
export function ValMessage({
  model,
  round,
  close,
}: {
  model: string;
  round: number;
  close: () => void;
}) {
  const { t } = useI18n();
  const transcript = useRef<HTMLDivElement>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [continuation, setContinuation] = useState<string>();
  const [warning, setWarning] = useState<
    'val.trimmed' | 'val.oversized' | null
  >(null);
  useEffect(() => {
    const el = transcript.current;
    if (el && turns.length) el.scrollTop = el.scrollHeight;
  }, [turns]);
  function reset() {
    setTurns([]);
    setContinuation(undefined);
    setWarning(null);
    setText('');
    setReply('');
    setError('');
  }
  const [text, setText] = useState('');
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => onClear(close), [close]);
  useEffect(
    () => () => {
      if (continuation) void call('val.forget', { round, continuation });
    },
    [continuation, round]
  );
  async function send() {
    if (busy || !text.trim()) return;
    setBusy(true);
    setError('');
    setReply('');
    let done = false;
    let timer: ReturnType<typeof setTimeout>;
    async function readProgress() {
      const value = await call('val.progress', { round });
      if (done) return;
      if (value.ok && typeof value.value === 'string' && value.value)
        setReply(value.value);
      timer = setTimeout(readProgress, 250);
    }
    timer = setTimeout(readProgress, 250);
    try {
      const result = await requestVal('val.review', {
        model,
        round,
        text,
        ...(continuation ? { continuation } : {}),
      });
      const why = errorFor(result);
      if (why) setError(t(why));
      if (result.kind === 'text') {
        const pair = { question: text, answer: result.text };
        const next = transcriptAfter(turns, pair);
        setWarning(next.warning ?? (warning ? 'val.trimmed' : null));
        setTurns(next.turns);
        setContinuation(result.continuation);
        setReply('');
        setText('');
      }
    } finally {
      done = true;
      clearTimeout(timer);
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogTitle>{t('val.ask')}</DialogTitle>
        <DialogDescription className="break-words">
          {model} · {t('val.one')}
        </DialogDescription>
        <Button disabled={busy} variant="outline" onClick={reset}>
          {t('val.new')}
        </Button>
        {turns.length > 0 && (
          <div className="max-h-[32vh] overflow-y-auto" ref={transcript}>
            {turns.map(({ question, answer }, index) => (
              <section
                key={index}
                className="mb-3 whitespace-pre-wrap break-words text-sm"
              >
                <h3 className="font-medium">{t('val.message')}</h3>
                <p>{question}</p>
                <h3 className="mt-2 font-medium">{t('val.reply')}</h3>
                <p>{answer}</p>
              </section>
            ))}
          </div>
        )}
        {warning && (
          <p role="status" className="text-muted-foreground text-xs">
            {t(warning)}
          </p>
        )}
        <Label htmlFor="val-message">{t('val.message')}</Label>
        <Textarea
          id="val-message"
          value={text}
          maxLength={messageLimit}
          disabled={busy}
          autoComplete="off"
          spellCheck={false}
          className="min-h-36"
          onChange={(event) => setText(event.target.value)}
        />
        <p className="text-muted-foreground text-xs">{t('val.destination')}</p>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {reply && (
          <section aria-live="polite">
            <h3 className="font-medium">{t('val.reply')}</h3>
            <p className="whitespace-pre-wrap break-words text-sm">{reply}</p>
          </section>
        )}
        <DialogFooter>
          {busy ? (
            <Button
              variant="outline"
              onClick={() => void requestVal('val.cancel', { round })}
            >
              {t('val.stop')}
            </Button>
          ) : (
            <Button variant="outline" onClick={close}>
              {t('app.cancel')}
            </Button>
          )}
          <Button
            id="val-send"
            data-model={model}
            data-round={round}
            data-continuation={continuation}
            disabled={busy || !text.trim()}
            onClick={(event) => {
              if (event.isTrusted) void send();
            }}
          >
            {t('val.review')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
