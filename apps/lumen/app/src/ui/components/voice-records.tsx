import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from '@tuturuuu/icons/lucide';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Button } from '@tuturuuu/ui/button';
import { DialogFooter } from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { Switch } from '@tuturuuu/ui/switch';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import type { ChatThread } from '../../chat/types';
import type { AskSource } from '../../generate/ask-context';
import { LOOKUPS } from '../../live-talk/tools';
import type { Lookup } from '../../voice/types';
import { useI18n } from '../i18n';
import { recordsQuery, useAgreeNearby, useSaveRecords } from '../lib/live-records';
import { collectionsQuery } from '../queries';
import { RecordFields } from './chat-source';
import { CollectionIcon } from './collection-icon';
import { SettingsRow } from './settings-section';
import { VoiceError } from './voice-parts';

/** Something the person confirms once in each project, before a switch goes on. */
function Notice({ title, terms, confirm, leave, error, busy, onAgree, onDone }: {
  title: string; terms: string[]; confirm: string; leave: string; error: unknown; busy: boolean; onAgree: () => void; onDone: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [checked, setChecked] = useState(false);
  return (
    <section aria-labelledby={id} className="grid gap-3">
      <h3 id={id} className="font-medium text-sm">{title}</h3>
      <ul className="list-disc space-y-1.5 pl-5 text-muted-foreground text-sm">
        {terms.map((term) => <li key={term}>{term}</li>)}
      </ul>
      <div className="flex items-center gap-2">
        <Checkbox id={`${id}-confirm`} checked={checked} onCheckedChange={(value) => setChecked(value === true)} />
        <Label htmlFor={`${id}-confirm`}>{confirm}</Label>
      </div>
      <VoiceError error={error} />
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>{leave}</Button>
        <Button disabled={!checked || busy} onClick={onAgree}>{t('talk.agree')}</Button>
      </DialogFooter>
    </section>
  );
}

/** What goes to Google and why it matters which plan the key has. */
export function RecordsNotice({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const save = useSaveRecords();
  return (
    <Notice title={t('talk.notice')} confirm={t('talk.paid')} leave={t('talk.without')} error={save.error} busy={save.isPending} onDone={onDone}
      terms={[t('talk.notice.sent'), t('talk.notice.recall', { setting: t('memory.use') }), t('talk.notice.limits'), t('talk.notice.saved'), t('talk.notice.free')]}
      onAgree={() => save.mutate({ on: true, paid: true }, { onSuccess: onDone })} />
  );
}

/** A natural talk listens from start to end, so it can hear people who don't know it. */
export function NearbyNotice({ onAgreed, onDone }: { onAgreed: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const agree = useAgreeNearby();
  return (
    <Notice title={t('talk.nearby')} confirm={t('talk.nearby.told')} leave={t('talk.nearby.without')} error={agree.error} busy={agree.isPending} onDone={onDone}
      terms={[t('talk.nearby.hears'), t('talk.nearby.sent')]} onAgree={() => agree.mutate(undefined, { onSuccess: () => { onAgreed(); onDone(); } })} />
  );
}

/** One switch with what it means right now. */
export function RecordsSwitch({ label, on, disabled, hint, onChange }: { label?: string; on: boolean; disabled?: boolean; hint: ReactNode; onChange: (on: boolean) => void }) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
      <div className="min-w-0 space-y-0.5 text-sm">
        <Label htmlFor={id} className="font-medium">{label ?? t('talk.look')}</Label>
        <p id={`${id}-hint`} className="text-muted-foreground">{hint}</p>
      </div>
      <Switch id={id} aria-describedby={`${id}-hint`} checked={on} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

/** In Settings > Chat, with the notice in the same place. */
export function RecordsSetting() {
  const { t } = useI18n();
  const state = useQuery(recordsQuery).data;
  const save = useSaveRecords();
  const [notice, setNotice] = useState(false);
  return (
    <>
      <SettingsRow label={t('talk.setting')} hint={<>{t('talk.settingHint')}<VoiceError error={save.error} /></>}>
        <Switch aria-label={t('talk.setting')} checked={state?.on ?? false} disabled={!state || save.isPending || notice}
          onCheckedChange={(on) => { if (on && !state?.agreed) setNotice(true); else save.mutate({ on }); }} />
      </SettingsRow>
      {notice && <div className="p-4 md:px-5"><RecordsNotice onDone={() => setNotice(false)} /></div>}
    </>
  );
}

export function useScopeLine() {
  const { t } = useI18n();
  return ({ scope, linked }: Pick<ChatThread, 'scope' | 'linked'>) => scope.kind === 'all' ? t('talk.scope.all') : t(linked ? 'talk.scope.linked' : `talk.scope.${scope.kind}`, { n: scope.ids.length });
}

const SHOWN = 6;

/**
 * A record that Gemini was given, in place of what was said. It opens inside the window of the talk: another window over
 * it would end the talk, because the microphone never stays on out of sight.
 */
export function TalkRecord({ source, onBack }: { source: AskSource; onBack: () => void }) {
  const { t } = useI18n();
  const button = useRef<HTMLButtonElement>(null);
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    const opener = document.activeElement;
    button.current?.focus();
    // Before the window hears it, which would close and end the talk.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      back.current();
    };
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('keydown', escape, true);
      if (opener instanceof HTMLElement) requestAnimationFrame(() => opener.focus());
    };
  }, []);
  return (
    <section aria-label={source.title || t('records.untitled')} data-talk-record className="grid gap-3 rounded-lg border p-3 text-sm">
      <Button ref={button} type="button" size="sm" variant="ghost" className="justify-self-start" onClick={onBack}><ArrowLeft aria-hidden="true" />{t('talk.back')}</Button>
      <div tabIndex={0} role="group" aria-label={source.title || t('records.untitled')} className="grid max-h-[28dvh] content-start gap-3 overflow-y-auto sm:max-h-[40dvh] [overflow-wrap:anywhere]">
        <p className="font-medium">{source.title || t('records.untitled')}</p>
        <RecordFields item={source} />
      </div>
    </section>
  );
}

/** What Lumen gave Gemini for one question, while it speaks. Each record opens in the window of the talk. */
export function Lookups({ items, onOpen }: { items: readonly Lookup[]; onOpen: (source: AskSource) => void }) {
  if (!items.length) return null;
  return <ul className="mt-2 grid gap-2">{items.map((lookup) => <LookupRow key={lookup.id} lookup={lookup} onOpen={onOpen} />)}</ul>;
}

function LookupRow({ lookup, onOpen }: { lookup: Lookup; onOpen: (source: AskSource) => void }) {
  const { t } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  const [all, setAll] = useState(false);
  const { kind, state, code, records } = lookup;
  const words = kind === 'skill' && lookup.words ? t(`skill.${lookup.words}.name` as Parameters<typeof t>[0]) : lookup.words ?? '';
  const said = code === 'lookup_question' ? t('talk.failed.lookup_question', { max: LOOKUPS.question })
    : code === 'lookup_talk' || code === 'sensitive_content' || code === 'not_found' ? t(`talk.failed.${code}`) : t('talk.failed');
  const line = state === 'running' ? t(`talk.running.${kind}`, { words }) : state === 'done' ? t(`talk.done.${kind}`, { words })
    : state === 'none' ? t('talk.none') : state === 'stopped' ? t('talk.stopped') : said;
  // One more record takes no more room than the button that would hide it.
  const shown = all || records.length <= SHOWN + 1 ? records : records.slice(0, SHOWN);
  return (
    <li className="min-w-0">
      <p className="text-muted-foreground text-xs">{line}</p>
      {records.length > 0 && (
        <ul className="chat-sources mt-1">
          {shown.map((record) => (
            <li key={record.id}>
              <button type="button" className="chat-source pl-2" onClick={() => onOpen(record)}>
                <CollectionIcon collection={collections?.find((item) => item.id === record.collectionId)} />
                <span className="truncate">{record.title || t('records.untitled')}</span>
              </button>
            </li>
          ))}
          {shown.length < records.length && (
            <li><Button type="button" size="sm" variant="ghost" className="h-7 px-2 font-normal text-xs" onClick={() => setAll(true)}>{t('talk.moreRecords', { n: records.length - shown.length })}</Button></li>
          )}
        </ul>
      )}
    </li>
  );
}
