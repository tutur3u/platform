import { useQuery } from '@tanstack/react-query';
import { useId, useLayoutEffect, useRef } from 'react';
import type { ChatScope, ChatTurn } from '../../chat/types';
import { SWITCHES } from '../../switches';
import { useI18n } from '../i18n';
import { nextQuestionsQuery } from '../mind-api';
import { QuestionButtons } from './question-buttons';

/** Under the last answer: what else stands out in the records it rests on. Lumen found it by counting, nothing is sent for it. */
export function NextQuestions({ turn, scope, onChoose, onShow }: {
  turn: ChatTurn; scope: ChatScope; onChoose: (text: string) => void;
  /** They came in below what is being read, before that is drawn. */
  onShow?: (section: HTMLElement) => void;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const { data: questions = [] } = useQuery({ ...nextQuestionsQuery(language, turn.id, scope), enabled: SWITCHES.nextQuestions && scope.kind !== 'records' && turn.sources.length > 0 });
  const section = useRef<HTMLElement>(null);
  const shown = SWITCHES.nextQuestions && questions.length > 0;
  useLayoutEffect(() => { if (section.current) onShow?.(section.current); }, [shown]);
  if (!shown) return null;
  return <section ref={section} aria-labelledby={id} data-next-questions="" className="min-w-0 pt-2 text-sm">
    <h3 id={id} className="font-medium text-muted-foreground text-xs">{t('ask.data.next')}</h3>
    <QuestionButtons questions={questions} onChoose={onChoose} />
  </section>;
}
