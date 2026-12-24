import { useQuery } from '@tanstack/react-query';
import { FileQuestion, ListChecks, NotebookText, Plus, Sparkles, Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import type { ChatScope } from '../../chat/types';
import { useI18n } from '../i18n';
import { scenarioPromptQuery } from '../guide-api';
import { useSampleQuestions } from '../samples-api';
import { type Answers, useLinkedText } from '../lib/scope-text';
import { collectionsQuery, titlesQuery } from '../queries';
import { CollectionIcon } from './collection-icon';
import { excerpt } from './conversation-text';

const SHOWN = 5;
const EMPTY_MS = 2_000;

/** A question, and the reply forming beside it: the conversation in miniature. */
export function ConversationEmblem() {
  return (
    <div className="chat-emblem" aria-hidden="true">
      <span className="chat-emblem-mine"><i /><i /></span>
      <span className="chat-emblem-theirs"><Sparkles /><i /><i /><i /></span>
    </div>
  );
}

export function ConversationHero({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <div className="chat-hero">
      <ConversationEmblem />
      <h2>{title}</h2>
      {body && <p>{body}</p>}
      {children}
    </div>
  );
}

/** A new thread: what it can read, and questions worth starting with. */
export function EmptyConversation({ scope, answers, hasModel, onChoose, onAdd, onSetup }: {
  scope: ChatScope;
  answers: Answers;
  hasModel: boolean;
  onChoose: (text: string) => void;
  onAdd: () => void;
  onSetup: () => void;
}) {
  const { t, language, collectionName } = useI18n();
  // Files may still be read in while this is open: look again until there is something to ask about.
  const collections = useQuery({ ...collectionsQuery, refetchInterval: ({ state }) => state.data?.some(({ count }) => count > 0) ? false : EMPTY_MS }).data;
  const linked = useLinkedText(scope, answers);
  const samples = useSampleQuestions(language);
  const scenario = useQuery(scenarioPromptQuery(scope.kind === 'collections' && scope.ids.length === 1 ? scope.ids[0] : undefined)).data;
  // What changed last is what people come to ask about. Chosen records keep to general questions.
  const recent = useQuery({ ...titlesQuery('', scope.kind === 'collections' ? scope.ids[0] : undefined, 8), enabled: scope.kind !== 'records' }).data ?? [];
  const named = scope.kind === 'records' ? [] : [...new Map(recent.map((item) => [excerpt(item.title, 60), item.collectionId]))]
    .filter(([name]) => name).slice(0, 2).map(([name, id]) => ({ name, collection: collections?.find((item) => item.id === id) }));
  const readable = scope.kind === 'records' ? [] : (collections ?? [])
    .filter((item) => item.count > 0 && (scope.kind === 'all' || scope.ids.includes(item.id)))
    .sort((a, b) => b.count - a.count);

  if (collections && scope.kind !== 'records' && readable.length === 0) {
    return (
      <ConversationHero title={t('conversation.noRecordsTitle')} body={t('conversation.noRecordsBody')}>
        <Button type="button" onClick={onAdd}><Plus aria-hidden="true" />{t('conversation.addData')}</Button>
      </ConversationHero>
    );
  }
  // A sample project comes with questions that its files can answer.
  const suggestions: { icon: ReactNode; label: string; text: string; spoken?: 'en' | 'vi' }[] = scope.kind === 'all' && samples.length ? samples.map(({ language: spoken, text }) => ({
    icon: <Sparkles aria-hidden="true" />, label: t(`samples.lang.${spoken}`), text, spoken,
  })) : [
    ...(scenario ? [{ icon: <Sparkles aria-hidden="true" />, label: t('guide.scenarioPrompt'), text: scenario.ask[language] }] : []),
    ...named.map(({ name, collection }) => ({
      icon: <CollectionIcon collection={collection} />, label: collection ? collectionName(collection) : t('chat.source'), text: t('conversation.about', { name }),
    })),
    { icon: <ListChecks aria-hidden="true" />, label: t('chat.actionsPrompt'), text: t('suggest.askActions') },
    { icon: <NotebookText aria-hidden="true" />, label: t('chat.summarize'), text: t('suggest.askSummary') },
    { icon: <Waypoints aria-hidden="true" />, label: t('chat.patterns'), text: t('suggest.askPatterns') },
    { icon: <FileQuestion aria-hidden="true" />, label: t('chat.gaps'), text: t('suggest.askGaps') },
  ].slice(0, 4);
  return (
    <ConversationHero title={t('conversation.emptyTitle')} body={t('conversation.emptyBody')}>
      {readable.length > 0 && (
        <ul className="chat-reach" aria-label={t('conversation.inScope')}>
          {readable.slice(0, SHOWN).map((item) => (
            <li key={item.id} title={collectionName(item)}>
              <CollectionIcon collection={item} />
              <span className="truncate">{collectionName(item)}</span>
              <span className="text-muted-foreground tabular-nums">{new Intl.NumberFormat(language).format(item.count)}</span>
            </li>
          ))}
          {readable.length > SHOWN && <li>{t('conversation.moreCollections', { n: readable.length - SHOWN })}</li>}
        </ul>
      )}
      {linked.short && <p className="text-sm">{linked.whole(readable.map((item) => collectionName(item)).join(', '))}</p>}
      {!hasModel && <Button type="button" onClick={onSetup}>{t('chat.setUpModel')}</Button>}
      {scope.kind === 'all' && samples.length > 0 && <h3 className="font-medium text-sm">{t('samples.ask')}</h3>}
      <ul className="chat-starters">
        {suggestions.map(({ icon, label, text, spoken }) => (
          <li key={text}>
            <button type="button" onClick={() => onChoose(text)}>
              {icon}
              <span><strong>{label}</strong><span lang={spoken}>{text}</span></span>
            </button>
          </li>
        ))}
      </ul>
    </ConversationHero>
  );
}
