import { useTranslations } from 'next-intl';
import { Reveal, RevealGroup, RevealItem } from '../shared/reveal';
import { SectionShell } from '../shared/section-shell';
import { BLOCK_COUNT, DayStrip, FRAGMENT_COUNT } from './day-strip';
import {
  DuplicateFigure,
  GlueFigure,
  StaleFigure,
  SymptomCard,
} from './symptom-cards';

/**
 * The problem, argued in two moves: what a day looks like now, and the three
 * ways that shows up in the week.
 */
export function ProblemSection() {
  const t = useTranslations('landing.problem');

  const symptoms = [
    {
      key: 'duplicated',
      tone: 'red' as const,
      figure: <DuplicateFigure />,
    },
    {
      key: 'stale',
      tone: 'orange' as const,
      figure: <StaleFigure />,
    },
    {
      key: 'glue',
      tone: 'yellow' as const,
      figure: <GlueFigure />,
    },
  ];

  return (
    <SectionShell
      bloom="red"
      eyebrow={t('eyebrow')}
      index="01"
      subtitle={t('subtitle')}
      title={t('title')}
    >
      <Reveal>
        <DayStrip
          consolidatedLabel={t('day.consolidated.label')}
          consolidatedMeta={t('day.consolidated.meta', { count: BLOCK_COUNT })}
          fragmentedLabel={t('day.fragmented.label')}
          fragmentedMeta={t('day.fragmented.meta', { count: FRAGMENT_COUNT })}
        />
      </Reveal>

      <RevealGroup className="grid gap-3 sm:grid-cols-3" stagger={0.08}>
        {symptoms.map((symptom, index) => (
          <RevealItem className="h-full" key={symptom.key}>
            <SymptomCard
              description={t(`symptoms.${symptom.key}.description` as never)}
              figure={symptom.figure}
              index={`0${index + 1}`}
              title={t(`symptoms.${symptom.key}.title` as never)}
              tone={symptom.tone}
            />
          </RevealItem>
        ))}
      </RevealGroup>
    </SectionShell>
  );
}
