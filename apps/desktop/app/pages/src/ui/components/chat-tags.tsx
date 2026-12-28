import { useQueries, useQuery } from '@tanstack/react-query';
import { FolderOutput, MessagesSquare, SlidersHorizontal, Unlink, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import type { ChatScope } from '../../chat/types';
import { PAGE_LINKED } from '../../chat-page/types';
import { DATASET_SENT, TAGS_MOST } from '../../chat-tags/sent';
import { ApiError } from '../api';
import { chatListQuery } from '../chat-api';
import { useI18n } from '../i18n';
import { type BoxTag, isAbout, itemsOf, lookAlike, tidyName } from '../lib/box-tags';
import { goesQuery } from '../lib/files-go';
import { inScope } from '../lib/tag-scope';
import { collectionsQuery } from '../queries';
import { settingsQuery } from '../settings-api';
import { useSettingsNavigation } from '../settings-navigation';
import { CollectionIcon } from './collection-icon';
import { ConversationHero } from './conversation-empty';
import { recordQuery } from './conversation-record';
import './page-chip.css';

export interface ShownTag { tag: BoxTag; name: string; icon: ReactNode; state: 'ready' | 'waits' | 'gone';
  /** Not part of what the chat is about. It goes along all the same, because the person chose it. */
  outside: boolean;
  /** Why what this chat was opened about cannot go along. It follows the rules of the page behind the window, unlike what was chosen with @. */
  refused?: 'files' | 'off' | 'scope';
  /** Of an earlier chat: who gets its messages, or nobody outside of this computer. */
  goes?: { who?: string } }

/** What was chosen, each once, with the names they have now, so what is sent is always what was shown. `to` answers next: a tagged chat waits until it is known who gets its messages, as files do. */
export function useShownTags(tags: readonly BoxTag[], scope?: ChatScope, files = 0, to?: { provider: string; model: string }): ShownTag[] {
  const { t, collectionName } = useI18n();
  const items = itemsOf(tags);
  const collections = useQuery({ ...collectionsQuery, enabled: items.length > 0 }).data;
  const chats = useQuery({ ...chatListQuery(''), enabled: items.some(({ type }) => type === 'chat') }).data;
  const found = useQueries({ queries: items.map(({ type, id }) => ({ ...recordQuery(id), enabled: type === 'record', staleTime: 30_000, retry: false })) });
  const receivers = useQuery({ ...goesQuery([], to?.provider, to?.model), enabled: Boolean(to) && items.some(({ type }) => type === 'chat') }).data?.receivers;
  const answers = receivers?.find(({ uses }) => uses.includes('answer'));
  const goes = to && receivers && { who: answers?.place === 'network' ? t('files.onNetwork', { name: answers.label }) : answers?.label };
  const about = items.some(isAbout);
  const values = useQuery({ ...settingsQuery, enabled: about }).data?.values;
  const all = items.map((tag, index): ShownTag => {
    /** Chosen from the menu a moment ago, so it is known without asking again. */
    const chosen = tag.label;
    const gone = (icon: ReactNode) => ({ tag, name: chosen ?? t('about.goneName'), icon, state: 'gone' as const, outside: false });
    if (tag.type === 'chat') {
      const icon = <MessagesSquare aria-hidden="true" />;
      const chat = chats?.find(({ id }) => id === tag.id);
      return chats && !chat ? gone(icon) : { tag, icon, name: tidyName(chat?.title ?? '') || chosen || t('chat.untitled'), state: (chat || chosen) && (!to || goes) ? 'ready' : 'waits', outside: !inScope(scope, tag), ...(goes && { goes }) };
    }
    if (tag.type === 'dataset') {
      const collection = collections?.find(({ id }) => id === tag.id);
      const icon = <CollectionIcon collection={collection} />;
      return collections && !collection ? gone(icon) : { tag, icon, name: collection ? tidyName(collectionName(collection)) || t('page.dataset') : chosen ?? '', state: collection ? 'ready' : 'waits', outside: !inScope(scope, tag) };
    }
    const { data, error } = found[index]!;
    const collection = collections?.find(({ id }) => id === (data?.collectionId ?? tag.dataset));
    const icon = <CollectionIcon collection={collection} />;
    if (error instanceof ApiError && error.code === 'not_found') return gone(icon);
    const name = data && collection ? tidyName(String(data.data[collection.fields[0]?.key ?? ''] ?? '')) || t('records.untitled') : undefined;
    const outside = Boolean(collection) && !inScope(scope, tag, collection!.id);
    const refused = !isAbout(tag) ? undefined : files ? 'files' : values && values['chat.page'] !== true ? 'off' : outside ? 'scope' : undefined;
    return { tag, icon, name: name ?? chosen ?? t('records.untitled'), state: collection && (data || chosen) ? 'ready' : 'waits', outside, ...(refused && { refused }) };
  });
  // Of two that look the same, each has the words that stand for it in the question.
  return all.map((item) => item.tag.label && all.some((other) => other !== item && lookAlike(other.name, item.name)) ? { ...item, name: item.tag.label } : item);
}

export type TagProblem = 'gone' | 'many' | 'chat' | NonNullable<ShownTag['refused']>;
/** Why the question cannot go with its tags now. It is said before anything is sent. */
export function tagProblem(shown: readonly ShownTag[]): TagProblem | undefined {
  return shown.some(({ state }) => state === 'gone') ? 'gone' : shown.length > TAGS_MOST ? 'many' : shown.some(({ tag, outside }) => tag.type === 'chat' && outside) ? 'chat' : shown.find(({ refused }) => refused)?.refused;
}
export const tagsReady = (shown: readonly ShownTag[]) => !tagProblem(shown) && shown.every(({ state }) => state === 'ready');

/** Above the question box: what was chosen for this question, what of it is from outside the chat, and why it can't be sent. */
export function TagRow({ shown, ended, onRemove, onNew }: { shown: readonly ShownTag[]; /** The chat was limited, and what was tagged before is outside now. */ ended?: boolean; onRemove: (tag: BoxTag) => void; onNew?: () => void }) {
  const { t } = useI18n();
  const settings = useSettingsNavigation();
  const past = ended && <p role="status"><Unlink aria-hidden="true" /><span>{t('about.ended')}</span></p>;
  if (!shown.length) return past ? <div className="page-chip-row chat-tag-row">{past}</div> : null;
  const about = shown.filter(({ tag }) => isAbout(tag));
  const problem = tagProblem(shown);
  const outside = shown.filter((item) => item.outside);
  const chats = shown.filter(({ goes }) => goes);
  const who = chats[0]?.goes?.who;
  const dataset = shown.filter(({ tag }) => tag.type === 'dataset');
  return (
    <div className="page-chip-row chat-tag-row">
      <ul aria-label={t('about.list')}>
        {shown.map(({ tag, name, icon, state, outside }) => (
          <li key={`${tag.type} ${tag.id}`} className="page-chip" data-gone={state === 'gone' || undefined} data-outside={outside || undefined} title={name}>
            {icon}<span className="truncate">{name}</span>
            <button type="button" aria-label={t('about.remove', { name })} title={t('about.remove', { name })} onPointerDown={(event) => event.preventDefault()} onClick={() => onRemove(tag)}><X aria-hidden="true" /></button>
          </li>
        ))}
      </ul>
      {problem ? <p role="alert">{t(`about.problem.${problem}`, { n: TAGS_MOST })}
        {problem === 'off' && <Button type="button" size="sm" variant="outline" onClick={() => settings.open('conversation')}><SlidersHorizontal aria-hidden="true" />{t('about.settings')}</Button>}
        {(problem === 'chat' || problem === 'scope') && onNew && <Button type="button" size="sm" variant="outline" onClick={onNew}>{t('bubble.new')}</Button>}</p> : <>
        {outside.length > 0 && <p role="status" data-outside=""><FolderOutput aria-hidden="true" /><span>{outside.length === 1 ? t('about.outside', { name: outside[0]!.name }) : t('about.outsideMany', { n: outside.length })}</span></p>}
        {chats.length > 0 && <p role="status">{who ? t(chats.length === 1 ? 'about.chatGoes' : 'about.chatsGo', { name: chats[0]!.name, n: chats.length, who }) : t(chats.length === 1 ? 'about.chatStays' : 'about.chatsStay', { name: chats[0]!.name, n: chats.length })}</p>}
        {past}
        {dataset.length > 0 && <p>{t('about.dataset', { n: DATASET_SENT })}</p>}
        {about.length === 1 && <p>{t('about.linked', { n: PAGE_LINKED })}</p>}
      </>}
    </div>
  );
}

/** A new chat about something, before anything was sent. */
export function AboutIntro({ shown, blocked }: { shown: readonly ShownTag[]; blocked: boolean }) {
  const { t } = useI18n();
  const [only] = shown;
  return <ConversationHero title={shown.length === 1 && only?.state === 'ready' ? t('about.title', { name: only.name }) : t('about.titlePlain')} body={t(blocked ? 'about.hintBlocked' : 'about.hint')} />;
}
