import { useQuery } from '@tanstack/react-query';
import { Link2, ListPlus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { AskSource } from '../../generate/ask-context';
import { LIBRARY, PROFILES } from '../../mind/types';
import { chatChangesSettingsQuery, type DirectChange, useChatChange } from '../chat-changes-api';
import { useI18n } from '../i18n';

export type ChangeKind = 'connect' | 'task';

/** Files that were read in and the person's own page are not changed from a chat. The server refuses them too. */
export const changeable = (collectionId: string) => collectionId !== LIBRARY && collectionId !== PROFILES;

/** The buttons for the chosen record. None while changes from chats are off, and no Connect without a `second` record for it. `returning` is the one that gets the keyboard back. */
export function ChangeButtons({ second, returning, onAsk }: { second: boolean; returning?: ChangeKind; onAsk: (kind: ChangeKind) => void }) {
  const { t } = useI18n();
  if (!useQuery(chatChangesSettingsQuery).data?.on) return null;
  return (
    <>
      {second && <Button type="button" size="sm" variant="ghost" autoFocus={returning === 'connect'} className="h-7 gap-1.5 px-2 text-xs" onClick={() => onAsk('connect')}><Link2 aria-hidden="true" />{t('graph.answerConnect')}</Button>}
      <Button type="button" size="sm" variant="ghost" autoFocus={returning === 'task'} className="h-7 gap-1.5 px-2 text-xs" onClick={() => onAsk('task')}><ListPlus aria-hidden="true" />{t('task.add')}</Button>
    </>
  );
}

/** Asks for the rest of a change. It ends as a card under the answer, and nothing is saved here. */
export function ChangeForm({ kind, from, to, threadId, turnId, onEnd }: {
  kind: ChangeKind;
  from: AskSource;
  /** The second record of a connection, once it is chosen on the map. */
  to?: AskSource;
  threadId: string;
  turnId: string;
  /** The card that was made, or nothing when the person thought better of it. */
  onEnd: (card?: string) => void;
}) {
  const { t, errorMessage } = useI18n();
  const make = useChatChange(threadId, turnId);
  const [words, setWords] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const ready = kind === 'task' || Boolean(to);
  useEffect(() => { if (ready) input.current?.focus({ preventScroll: true }); }, [ready, to?.id]);
  // The same press sent twice makes one card. Another record or other words are another press.
  const press = useRef({ what: '', ref: '' });
  const name = (source: AskSource) => source.title || t('records.untitled');
  const send = (event: FormEvent) => {
    event.preventDefault();
    const text = words.trim();
    const change: DirectChange | undefined = kind === 'task' ? text ? { do: 'task', title: text, about: from.id } : undefined
      : to && { do: 'connect', from: from.id, to: to.id, ...(text && { label: text }) };
    if (!change || make.isPending) return;
    const what = JSON.stringify(change);
    if (press.current.what !== what) press.current = { what, ref: crypto.randomUUID() };
    make.mutate({ ref: press.current.ref, change }, { onSuccess: (item) => onEnd(item.id) });
  };
  return (
    <form className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" onSubmit={send}>
      <span role="status" className={`min-w-0 basis-full break-words ${ready ? 'font-medium' : 'text-muted-foreground text-xs'}`}>
        {kind === 'task' ? name(from) : to ? t('graph.answerPair', { a: name(from), b: name(to) }) : t('graph.answerPick', { name: name(from) })}
      </span>
      {ready && <Input ref={input} value={words} maxLength={kind === 'task' ? 200 : 60} autoComplete="off" className="h-8 min-w-32 flex-1"
        placeholder={t(kind === 'task' ? 'task.title' : 'relationships.labelPlaceholder')} aria-label={t(kind === 'task' ? 'task.title' : 'relationships.label')}
        onChange={(event) => setWords(event.target.value)} />}
      <span className="ml-auto flex items-center gap-1.5">
        <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => onEnd()}>{t('app.cancel')}</Button>
        {ready && <Button type="submit" size="sm" className="h-8 px-2 text-xs" disabled={make.isPending || (kind === 'task' && !words.trim())}>{t(kind === 'task' ? 'task.add' : 'graph.answerConnect')}</Button>}
      </span>
      {make.isError && <p role="alert" className="basis-full text-destructive text-xs">{errorMessage(make.error)}</p>}
    </form>
  );
}
