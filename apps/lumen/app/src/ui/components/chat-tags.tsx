import { useQueries, useQuery } from '@tanstack/react-query';
import { SlidersHorizontal, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import type { ChatScope } from '../../chat/types';
import { PAGE_LINKED } from '../../chat-page/types';
import type { ChatTag } from '../../chat-tags/types';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { collectionsQuery } from '../queries';
import { settingsQuery } from '../settings-api';
import { useSettingsNavigation } from '../settings-navigation';
import { CollectionIcon } from './collection-icon';
import { ConversationHero } from './conversation-empty';
import { recordQuery } from './conversation-record';
import './page-chip.css';

export interface ShownTag { tag: ChatTag; name: string; icon: ReactNode; state: 'ready' | 'waits' | 'gone'; dataset?: string }

/** The tagged records with the names they have now, so what is sent is always what was shown. */
export function useShownTags(tags: readonly ChatTag[]): ShownTag[] {
  const { t } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  const found = useQueries({ queries: tags.map(({ id }) => ({ ...recordQuery(id), staleTime: 30_000, retry: false })) });
  return tags.map((tag, index) => {
    const { data, error } = found[index]!;
    const collection = data && collections?.find((item) => item.id === data.collectionId);
    if (error instanceof ApiError && error.code === 'not_found') return { tag, name: t('about.goneName'), icon: <CollectionIcon collection={undefined} />, state: 'gone' };
    return { tag, icon: <CollectionIcon collection={collection} />, state: collection ? 'ready' : 'waits', dataset: data?.collectionId,
      name: (collection && String(data.data[collection.fields[0]?.key ?? ''] ?? '').trim()) || t('records.untitled') };
  });
}

/** Why the question cannot take its tags along now. It is said before anything is sent. */
export function useTagProblem(shown: readonly ShownTag[], files: number, scope?: ChatScope): 'gone' | 'files' | 'off' | 'scope' | undefined {
  const values = useQuery(settingsQuery).data?.values;
  if (!shown.length) return undefined;
  if (shown.some(({ state }) => state === 'gone')) return 'gone';
  if (files) return 'files';
  if (values && values['chat.page'] !== true) return 'off';
  const outside = scope && scope.kind !== 'all' && shown.some(({ tag, dataset }) => dataset && !scope.ids.includes(scope.kind === 'records' ? tag.id : dataset));
  return outside ? 'scope' : undefined;
}

/** Above the question box: what was chosen for this question, what goes along with it, and why it can't be sent. */
export function TagRow({ shown, problem, onRemove, onNew }: { shown: readonly ShownTag[]; problem: ReturnType<typeof useTagProblem>; onRemove: (tag: ChatTag) => void; onNew: () => void }) {
  const { t } = useI18n();
  const settings = useSettingsNavigation();
  if (!shown.length) return null;
  return (
    <div className="page-chip-row chat-tag-row">
      <ul aria-label={t('about.list')}>
        {shown.map(({ tag, name, icon, state }) => (
          <li key={`${tag.type} ${tag.id}`} className="page-chip" data-gone={state === 'gone' || undefined} title={name}>
            {icon}<span className="truncate">{name}</span>
            <button type="button" aria-label={t('about.remove', { name })} title={t('about.remove', { name })} onClick={() => onRemove(tag)}><X aria-hidden="true" /></button>
          </li>
        ))}
      </ul>
      {problem ? <p role="alert">{t(`about.problem.${problem}`)}
        {problem === 'off' && <Button type="button" size="sm" variant="outline" onClick={() => settings.open('conversation')}><SlidersHorizontal aria-hidden="true" />{t('about.settings')}</Button>}
        {problem === 'scope' && <Button type="button" size="sm" variant="outline" onClick={onNew}>{t('bubble.new')}</Button>}</p>
        : shown.length === 1 && <p>{t('about.linked', { n: PAGE_LINKED })}</p>}
    </div>
  );
}

/** Below a question without an answer: what it was about, which goes along when it is tried again. */
export function SentTags({ tags }: { tags: readonly ChatTag[] }) {
  const { t } = useI18n();
  const shown = useShownTags(tags);
  return (
    <div className="mt-1 flex flex-wrap items-center justify-end gap-1.5 text-muted-foreground text-xs">
      <span>{t('about.sent')}</span>
      {shown.map(({ tag, name, icon, state }) => <span key={`${tag.type} ${tag.id}`} className="page-chip page-chip-still" data-gone={state === 'gone' || undefined} title={name}>{icon}<span className="truncate">{name}</span></span>)}
    </div>
  );
}

/** A new chat about something, before anything was sent. */
export function AboutIntro({ shown, blocked }: { shown: readonly ShownTag[]; blocked: boolean }) {
  const { t } = useI18n();
  const [only] = shown;
  return <ConversationHero title={shown.length === 1 && only?.state === 'ready' ? t('about.title', { name: only.name }) : t('about.titlePlain')} body={t(blocked ? 'about.hintBlocked' : 'about.hint')} />;
}
