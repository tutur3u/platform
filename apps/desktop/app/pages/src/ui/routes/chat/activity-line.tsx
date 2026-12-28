import { Disclosure, DisclosureTitle } from '../../components/disclosure';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  type Stage,
  stageName,
} from '../../../../../src/shared/lumen-activity';
import { useI18n } from '../../i18n';
import { call, onChange } from '../../this-mac';

const labels = {
  thinking: 'step.thinking',
  search: 'step.searched',
  history: 'search.history',
  context: 'step.readNext',
  links: 'search.linked',
  recall: 'memory.saved',
  outline: 'step.planned',
  answer: 'step.wrote',
  citations: 'chat.app.sources',
  complete: 'stats.title',
} as const;

const tools = {
  search: 'step.searched',
  open: 'search.open',
  linked: 'search.linked',
  history: 'search.history',
} as const;

function Step({ stage }: { stage: Stage }) {
  const { t, language } = useI18n();
  if (typeof stage === 'string') return t(labels[stage]);
  const duration = stage.durationMs ?? stage.elapsedMs;
  return (
    <>
      {t(stage.tool ? tools[stage.tool] : labels[stage.kind])}
      {stage.count !== undefined &&
        ` · ${stage.count.toLocaleString(language)}`}
      {duration !== undefined && (
        <span className="ml-2 tabular-nums">
          {stage.durationMs === undefined &&
            stage.elapsedMs !== undefined &&
            '+'}
          {duration.toLocaleString(language)} ms
        </span>
      )}
    </>
  );
}

export function useExpandedActivity() {
  const { data, refetch } = useQuery({
    queryKey: ['chat-display'],
    queryFn: async () => {
      const reply = await call('chat.display');
      return reply.ok && reply.value === true;
    },
    staleTime: Infinity,
    gcTime: 0,
  });
  useEffect(() => onChange(() => void refetch()), [refetch]);
  return data === true;
}

export function ActivityLine({
  stages,
  expanded = false,
}: {
  stages: Stage[];
  expanded?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(expanded);
  useEffect(() => setOpen(expanded), [expanded]);
  return (
    <Disclosure
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="mb-2 text-muted-foreground text-sm"
    >
      <DisclosureTitle className="cursor-pointer">
        {t(stages.length === 1 ? 'activity.step' : 'activity.steps', {
          n: stages.length,
        })}
        {' · '}
        {t(labels[stageName(stages[stages.length - 1]!)])}
      </DisclosureTitle>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        {stages.map((stage, index) => (
          <li key={`${index}-${stageName(stage)}`}>
            <Step stage={stage} />
          </li>
        ))}
      </ol>
    </Disclosure>
  );
}
