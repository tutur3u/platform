import { useQuery } from '@tanstack/react-query';
import { Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import type { ChatThread } from '../../chat/types';
import { useI18n } from '../i18n';
import { scenarioPromptQuery } from '../guide-api';
import { useSampleQuestions } from '../samples-api';
import { type Answers, useLinkedText } from '../lib/scope-text';
import { collectionsQuery } from '../queries';
import { type Ask, AskLines, useDataQuestions } from './data-questions';
import { ReadingLine } from './reading-line';

const EMPTY_MS = 2_000;
const NONE: Ask[] = [];
const GENERAL = ['suggest.askActions', 'suggest.askSummary', 'suggest.askPatterns'] as const;

export function ConversationHero({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <div className="chat-hero">
      <h2>{title}</h2>
      {body && <p>{body}</p>}
      {children}
    </div>
  );
}

/** The one set of questions a new chat offers, or nothing until it is known which. A sample project has its own, any other those made from its records. */
function useAsks(scope: ChatThread['scope']): { label: string; asks: Ask[] } | undefined {
  const { t, language } = useI18n();
  const one = scope.kind === 'collections' && scope.ids.length === 1 ? scope.ids[0] : undefined;
  const samples = useSampleQuestions(language);
  const scenario = useQuery(scenarioPromptQuery(one));
  const questions = useDataQuestions(scope.kind === 'collections' ? scope.ids : undefined, scope.kind !== 'records');
  const general = { label: t('samples.ask'), asks: GENERAL.map((key) => ({ key, text: t(key) })) };
  if (scope.kind === 'records') return general;
  if (scope.kind === 'all' && !samples) return undefined;
  if (scope.kind === 'all' && samples?.length) return { label: t('samples.ask'), asks: samples.map(({ language: spoken, text }) => ({ key: text, text, spoken })) };
  if (one && scenario.isPending) return undefined;
  if (scenario.data) return { label: t('samples.ask'), asks: [{ key: 'scenario', text: scenario.data.ask[language] }] };
  if (!questions) return undefined;
  return questions.length ? { label: t('ask.data.title'), asks: questions.map((question) => ({ key: question.id, text: question.text, question })) } : general;
}

/** A new thread: what to ask, and a few questions to start with. What it reads is said only when that is not everything. */
export function EmptyConversation({ scope, linked: included, answers, oneLine, onChoose, onAdd, onSetup }: Pick<ChatThread, 'scope' | 'linked'> & {
  answers: Answers;
  /** In the small window: only questions that fit on a line there. */
  oneLine?: boolean;
  onChoose: (text: string) => void;
  onAdd: () => void;
  /** Only where no model is set up yet and nothing else says so. */
  onSetup?: () => void;
}) {
  const { t, collectionName } = useI18n();
  // Files may still be read in while this is open: look again until there is something to ask about.
  const collections = useQuery({ ...collectionsQuery, refetchInterval: ({ state }) => state.data?.some(({ count }) => count > 0) ? false : EMPTY_MS }).data;
  const linked = useLinkedText({ scope, linked: included }, answers);
  const offered = useAsks(scope);
  const readable = scope.kind === 'records' ? [] : (collections ?? [])
    .filter((item) => item.count > 0 && (scope.kind === 'all' || scope.ids.includes(item.id)))
    .sort((a, b) => b.count - a.count);

  if (collections && scope.kind !== 'records' && readable.length === 0) {
    return (
      <ConversationHero title={t('conversation.noRecordsTitle')} body={t('conversation.noRecordsBody')}>
        <ReadingLine />
        <Button type="button" onClick={onAdd}><Plus aria-hidden="true" />{t('conversation.addData')}</Button>
      </ConversationHero>
    );
  }
  return (
    <ConversationHero title={t('conversation.emptyTitle')}>
      <ReadingLine />
      {scope.kind === 'collections' && <p className="text-sm">{linked.whole(readable.map((item) => collectionName(item)).join(', '))}</p>}
      {onSetup && <Button type="button" onClick={onSetup}>{t('chat.setUpModel')}</Button>}
      <AskLines label={offered?.label ?? ''} asks={offered?.asks ?? NONE} oneLine={oneLine} onChoose={onChoose} />
    </ConversationHero>
  );
}
