import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { MessagesSquare, TriangleAlert } from '@tuturuuu/icons/lucide';
import { createContext, type MouseEvent, type ReactNode, use, useMemo } from 'react';
import type { TagUsed } from '../../chat-tags/sent';
import type { AskSource } from '../../generate/ask-context';
import { useI18n } from '../i18n';
import { type BoxTag, isAbout, itemsOf, sameItem, sentTags, wordsAt } from '../lib/box-tags';
import { makeRoom } from '../large-chat';
import { collectionsQuery } from '../queries';
import { CollectionIcon } from './collection-icon';
import { useShownTags } from './chat-tags';
import { Markdown } from './markdown';
import './sent-tags.css';

/** Opens a record in front of the chat, as large as records open everywhere. The chat it stands in says how. */
export const OpenTagged = createContext<((item: AskSource) => void) | undefined>(undefined);

/** A tag as a link to what it stands for, by its id, so a new name changes nothing. What was deleted says so. */
function TagLink({ tag, className, children }: { tag: TagUsed; className?: string; children: ReactNode }) {
  const { t } = useI18n();
  const open = use(OpenTagged);
  const { type, id, title, collectionId } = tag;
  if (title === undefined) return <span className={className} data-gone=""><span>{children}</span> {t('tag.gone')}</span>;
  const link = { className, title, onClick: (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    // A record opens like the source of an answer. For a page the chat makes room, and stays beside it.
    if (type === 'record' && id && collectionId && open) { event.preventDefault(); open({ id, collectionId, title, linked: false }); } else makeRoom();
  }, children } as const;
  if (type === 'record' && id && collectionId) return <Link to="/c/$collectionId" params={{ collectionId }} search={{ record: id }} {...link} />;
  if (type === 'dataset' && id) return <Link to="/c/$collectionId" params={{ collectionId: id }} search={{}} {...link} />;
  if (type === 'chat' && id) return <Link to="/chat" search={{ thread: id }} {...link} />;
  return <span className={className}>{children}</span>;
}

/** The person's own words of a question, with the tags in them. `question` is the whole text, which the places count from. */
export function QuestionText({ question, text, tags }: { question: string; text: string; tags?: readonly TagUsed[] }) {
  const mentions = useMemo(() => {
    const found = new Map<string, TagUsed>();
    for (const tag of tags ?? []) { const words = wordsAt(question, tag.at); if (words && !found.has(words)) found.set(words, tag); }
    return found.size ? [...found].map(([words, tag]) => ({ words, show: (children: ReactNode) => <TagLink tag={tag} className="chat-tag">{children}</TagLink> })) : undefined;
  }, [question, tags]);
  return <Markdown text={text} mentions={mentions} />;
}

/** Tags without words of their own stand above the message. */
export function SentTags({ question, tags = [] }: { question: string; tags?: readonly TagUsed[] }) {
  const { t } = useI18n();
  const above = tags.filter(({ at }) => !wordsAt(question, at));
  const collections = useQuery({ ...collectionsQuery, enabled: above.length > 0 }).data;
  if (!above.length) return null;
  return (
    <ul className="chat-sent-tags" aria-label={t('tag.sent')}>
      {above.map((tag, index) => (
        <li key={index}>
          <TagLink tag={tag} className="chat-tag">
            {tag.type === 'chat' ? <MessagesSquare aria-hidden="true" /> : <CollectionIcon collection={collections?.find(({ id }) => id === (tag.type === 'dataset' ? tag.id : tag.collectionId))} />}
            <span className="truncate">{tag.title ?? (tag.type === 'dataset' ? t('page.dataset') : t('tag.item'))}</span>
          </TagLink>
        </li>
      ))}
    </ul>
  );
}

/** What of the tags the model did not get, or not whole. Lumen says it, as a model often does not. */
export function TagsLeft({ tags = [] }: { tags?: readonly TagUsed[] }) {
  const { t, language } = useI18n();
  const count = (n = 0) => n.toLocaleString(language);
  const lines = [...new Set(tags.flatMap(({ type, title, part, sent, total }) => {
    const name = title ?? t('tag.item');
    if (type === 'dataset') return total ? [t('tag.records', { name, n: count(sent), total: count(total) })] : [];
    return part ? [t('tag.part', { name })] : [];
  }))];
  return lines.map((line) => <p key={line} className="chat-tags-left"><TriangleAlert aria-hidden="true" /><span>{line}</span></p>);
}

/** The tags of a question that has no stored answer yet, in the same form. */
const NONE: readonly BoxTag[] = [];
export function useOutgoingTags(question: string, tags = NONE): TagUsed[] {
  const shown = useShownTags(tags);
  return useMemo(() => [...itemsOf(tags.filter(isAbout)), ...sentTags(question, tags)].map((tag): TagUsed => {
    const item = shown.find((each) => sameItem(each.tag, tag));
    return { type: tag.type, id: tag.id, ...('at' in tag && { at: tag.at }), ...(item && item.state !== 'gone' ? { title: item.name, collectionId: item.tag.dataset } : {}) };
  }), [question, tags, shown.map(({ name, state }) => `${state} ${name}`).join('\n')]);
}
