import { useQuery } from '@tanstack/react-query';
import { Copy, Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { type ReactNode, type RefObject, useState } from 'react';
import { useI18n } from '../i18n';
import { keysQuery } from '../keys-api';
import { copyText } from '../lib/clipboard';
import { useSettingsNavigation } from '../settings-navigation';

/** Whether calls have a Google key to use. True until the keys are known: the server checks again. */
function useGoogleKey() {
  const google = useQuery(keysQuery).data?.providers.find((item) => item.name === 'google');
  return !google || google.slots.some((slot) => slot.id === google.active && slot.set && !slot.pending);
}

/** What is sent and what it costs, then the action that agrees to it. */
export function VoiceConsent({ terms, onLeave, children }: { terms: string[]; onLeave: () => void; children: ReactNode }) {
  const { t } = useI18n();
  const settings = useSettingsNavigation();
  const ready = useGoogleKey();
  return (
    <>
      <ul className="list-disc space-y-1.5 pl-5 text-muted-foreground text-sm">
        {terms.map((term) => <li key={term}>{term}</li>)}
      </ul>
      {ready ? <DialogFooter>{children}</DialogFooter> : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
          <p className="text-sm">{t('voice.needsKey')}</p>
          <Button variant="outline" size="sm" onClick={() => { onLeave(); settings.open('models'); }}>{t('keys.addInSettings')}</Button>
        </div>
      )}
    </>
  );
}

/** Written to directly: it changes many times a second. */
export function LevelBar({ ref }: { ref: RefObject<HTMLDivElement | null> }) {
  return (
    <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div ref={ref} className="h-full origin-left scale-x-0 rounded-full bg-primary" />
    </div>
  );
}

export function showLevel(ref: RefObject<HTMLDivElement | null>, level: number) {
  if (ref.current) ref.current.style.transform = `scaleX(${level.toFixed(2)})`;
}

export function VoiceError({ error }: { error: unknown }) {
  const { errorMessage } = useI18n();
  return error ? <p role="alert" className="text-destructive text-sm">{errorMessage(error)}</p> : null;
}

/** The transcript as a draft. Only the button moves it into the message, which is still unsent. */
export function VoiceDraft({ room, initial, disabled, onAdd, children }: {
  room: number; initial: string; disabled: boolean; onAdd: (text: string) => void; children?: ReactNode;
}) {
  const { t } = useI18n();
  const [text, setText] = useState(initial);
  const value = text.trim();
  const tooLong = value.length > room;
  return (
    <>
      <div className="space-y-1.5">
        <Textarea value={text} placeholder={t('voice.transcript')} onChange={(event) => setText(event.target.value)} aria-label={t('voice.transcript')} aria-invalid={tooLong}
          className="max-h-[40dvh] min-h-32 overflow-y-auto text-base leading-6" />
        {tooLong && <p role="status" className="text-destructive text-sm">{t('voice.tooLong', { n: value.length, max: room })}</p>}
      </div>
      <DialogFooter>
        {children}
        <Button variant="outline" disabled={!value} onClick={() => void copyText(value).then((copied) => {
          if (copied) toast.success(t('voice.copied'));
          else toast.error(t('error.clipboard'));
        })}><Copy aria-hidden="true" />{t('voice.copy')}</Button>
        <Button disabled={disabled || !value || tooLong} onClick={() => onAdd(value)}><Plus aria-hidden="true" />{t('voice.add')}</Button>
      </DialogFooter>
    </>
  );
}

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
