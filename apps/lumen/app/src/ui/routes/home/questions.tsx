import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from '@tuturuuu/icons/lucide';
import { useId, useState } from 'react';
import { ExploreTour } from '../../components/explore-tour';
import { inNewChat, QuestionButtons } from '../../components/question-buttons';
import { useI18n } from '../../i18n';
import { importResultQuery } from '../../import-api';
import { dataQuestionsQuery } from '../../mind-api';
import { readPreference, writePreference } from '../../preferences';

const SHOWN = 3;
const FOLDED = 'lumen.homeQuestionsFolded';

/** The first of the questions a new chat would show. The card of an import has its own, and one list of them is enough.
 * They can name people or amounts, so the person can fold them away. They stay so until the heading is pressed again. */
export function HomeQuestions() {
  const { t, language } = useI18n();
  const id = useId();
  const [folded, setFolded] = useState(() => readPreference(FOLDED) === 'true');
  const imported = useQuery(importResultQuery);
  // Nobody sees them while they are folded away, so they are not asked for. The heading stays, also until they are there.
  const [opened, setOpened] = useState(false);
  const { data: questions = [], isPending } = useQuery({ ...dataQuestionsQuery(language), enabled: !folded });
  if (imported.isPending || imported.data?.result?.questions.length || !(folded || questions.length || (opened && isPending))) return null;
  return <section aria-labelledby={id} data-home-questions="" className="min-w-0 text-sm">
    <h2 id={id} className="font-medium text-muted-foreground text-xs">
      <button type="button" aria-expanded={!folded} aria-controls={folded ? undefined : `${id}-list`} className="inline-flex min-h-6 items-center gap-1 rounded-sm hover:text-foreground"
        onClick={() => { writePreference(FOLDED, String(!folded)); setFolded(!folded); setOpened(folded); }}>
        {t('ask.data.title')}<ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 transition-transform motion-reduce:transition-none ${folded ? '' : 'rotate-180'}`} />
      </button>
    </h2>
    {!folded && <div id={`${id}-list`}><QuestionButtons questions={questions.slice(0, SHOWN)} /><div className="pt-2"><ExploreTour onChoose={inNewChat} /></div></div>}
  </section>;
}
