import { useQuery } from '@tanstack/react-query';
import { FileQuestion, ListChecks, NotebookText, Plus, Sparkles, Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import type { ChatScope } from '../../chat/types';
import { useI18n } from '../i18n';
import { scenarioPromptQuery } from '../guide-api';
import { collectionsQuery } from '../queries';
import { CollectionIcon } from './collection-icon';

const SHOWN = 5;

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
export function EmptyConversation({ scope, hasModel, onChoose, onAdd, onSetup }: {
  scope: ChatScope;
  hasModel: boolean;
  onChoose: (text: string) => void;
  onAdd: () => void;
  onSetup: () => void;
}) {
  const { t, language, collectionName } = useI18n();
  const collections = useQuery(collectionsQuery).data;
  const scenario = useQuery(scenarioPromptQuery(scope.kind === 'collections' && scope.ids.length === 1 ? scope.ids[0] : undefined)).data;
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
  const suggestions = [
    ...(scenario ? [{ Icon: Sparkles, label: t('guide.scenarioPrompt'), text: scenario.ask[language] }] : []),
    { Icon: NotebookText, label: t('chat.summarize'), text: t('suggest.askSummary') },
    { Icon: ListChecks, label: t('chat.actionsPrompt'), text: t('suggest.askActions') },
    { Icon: Waypoints, label: t('chat.patterns'), text: t('suggest.askPatterns') },
    { Icon: FileQuestion, label: t('chat.gaps'), text: t('suggest.askGaps') },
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
      <ul className="chat-starters">
        {suggestions.map(({ Icon, label, text }) => (
          <li key={label}>
            <button type="button" onClick={() => onChoose(text)}>
              <Icon aria-hidden="true" />
              <span><strong>{label}</strong><span>{text}</span></span>
            </button>
          </li>
        ))}
      </ul>
      {!hasModel && <Button type="button" variant="outline" onClick={onSetup}>{t('chat.setUpModel')}</Button>}
    </ConversationHero>
  );
}
