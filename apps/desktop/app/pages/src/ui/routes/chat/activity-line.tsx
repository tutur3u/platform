import { Disclosure, DisclosureTitle } from '../../components/disclosure';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useState } from 'react';
import {
  type Stage,
  stageName,
  stepsOf,
  usedFor,
} from '../../../../../src/shared/lumen-activity';
import { useI18n } from '../../i18n';
import { call, onChange } from '../../this-mac';

const labels = {
  thinking: 'step.thinking',
  search: 'step.searched',
  history: 'chat.app.step.history',
  context: 'step.readNext',
  links: 'search.linked',
  recall: 'memory.saved',
  profile: 'chat.app.step.profile',
  memories: 'chat.app.used.memories',
  chats: 'chat.app.used.chats',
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

function Took({ ms }: { ms?: number }) {
  const { language } = useI18n();
  return ms === undefined ? null : (
    <span className="ml-2 tabular-nums">{ms.toLocaleString(language)} ms</span>
  );
}

function Step({ stage }: { stage: Stage }) {
  const { t, language } = useI18n();
  if (typeof stage === 'string') return t(labels[stage]);
  return (
    <>
      {t(stage.tool ? tools[stage.tool] : labels[stage.kind])}
      {stage.count !== undefined &&
        ` · ${stage.count.toLocaleString(language)}`}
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

/**
 * One quiet line above the bubble, for what an answer used. How long each step
 * took is only inside. Without anything used there is none, unless the person
 * wants to see all steps.
 */
export function ActivityLine({
  stages,
  expanded = false,
  children,
}: {
  stages: Stage[];
  expanded?: boolean;
  /** What else belongs to how this was answered. */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(expanded);
  useEffect(() => setOpen(expanded), [expanded]);
  const used = usedFor(stages);
  if (!used && !(expanded && stages.length)) return null;
  const { steps, total } = stepsOf(stages);
  return (
    <Disclosure
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="chat-steps"
    >
      <DisclosureTitle className="cursor-pointer">
        {t(`chat.app.used.${used ?? 'none'}`)}
      </DisclosureTitle>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        {steps.map(({ stage, ms }, index) => (
          <li key={`${index}-${stageName(stage)}`}>
            <Step stage={stage} />
            <Took ms={ms} />
          </li>
        ))}
        {total !== undefined && (
          <li data-total="">
            {t('chat.app.step.total')}
            <Took ms={total} />
          </li>
        )}
      </ol>
      {children}
    </Disclosure>
  );
}
