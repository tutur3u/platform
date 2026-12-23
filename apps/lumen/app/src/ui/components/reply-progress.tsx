import { Brain, ChevronRight, ListChecks } from '@tuturuuu/icons/lucide';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { ActivityStep, ChatActivity, ChatThinking } from '../../chat/types';
import { plainLines } from '../../domain/plain-text';
import { useI18n } from '../i18n';
import { StepList } from './chat-activity';
import './chat-activity.css';

/** What happened, from the steps that ran. A number nobody measured is left out, not guessed. */
export function useStepLine(steps: readonly ActivityStep[]) {
  const { t, language } = useI18n();
  const count = new Intl.NumberFormat(language);
  const step = (kind: ActivityStep['kind']) => steps.find((item) => item.kind === kind);
  const context = step('context');
  const recall = step('recall');
  const read = context?.count ?? 0;
  const line = [
    context?.of !== undefined && t(context.of === 1 ? 'activity.searchedOne' : 'activity.searchedMany', { n: count.format(context.of) }),
    context && (!read ? t('activity.readNone') : context.of !== undefined ? t('activity.readOf', { n: count.format(read) })
      : t(read === 1 ? 'activity.readOne' : 'activity.readMany', { n: count.format(read) })),
    recall?.count && t('activity.usedMemory'),
    step('outline') && t('activity.planned'),
  ].filter(Boolean).join(' · ');
  return line.charAt(0).toLocaleUpperCase(language) + line.slice(1);
}

/** One line of what Lumen did for an answer. It opens to every step with its time. */
export function ReplySteps({ activity }: { activity: ChatActivity }) {
  const { t } = useI18n();
  const line = useStepLine(activity.steps);
  if (!activity.steps.length) return null;
  return (
    <Fold icon={<ListChecks aria-hidden="true" />} label={line || t('activity.steps', { n: activity.steps.length })}>
      <StepList steps={activity.steps} />
      {activity.outline && <p><strong>{t('activity.checklist')}</strong>{activity.outline}</p>}
      {activity.mode === 'summary' && !activity.summary && !activity.thinking && <p>{t('activity.unavailable')}</p>}
    </Fold>
  );
}

/** What is happening now, while nothing has been written yet or the answer grows. */
export function LiveSteps({ steps, writing, thinking }: { steps: readonly ActivityStep[]; writing: boolean; thinking: boolean }) {
  const { t } = useI18n();
  const done = useStepLine(steps);
  const last = steps.at(-1)?.kind;
  const now = writing || thinking ? '' : t(last === 'outline' ? 'activity.now.plan' : last === 'answer' || last === 'recall' ? 'activity.now.answer'
    : last === 'context' || last === 'links' || last === 'left' ? 'activity.now.read' : 'activity.now.search');
  const line = [done, now].filter(Boolean).join(' · ');
  return line ? <p className="chat-now"><ListChecks aria-hidden="true" /><span>{line}</span></p> : null;
}

/** The model's thinking as it returned it, folded away. Nothing shows when none came back. */
export function ReplyThinking({ activity }: { activity: ChatActivity }) {
  const { t } = useI18n();
  const seconds = useSeconds();
  // Earlier answers stored only a summary, without its time.
  const thinking: Omit<ChatThinking, 'ms'> & { ms?: number } | undefined = activity.thinking ?? (activity.summary ? { text: activity.summary, kind: 'summary' } : undefined);
  if (!thinking?.text.trim()) return null;
  return (
    <Fold icon={<Brain aria-hidden="true" />} label={thinking.ms === undefined ? t('activity.thinking') : t('activity.thoughtFor', { time: seconds(thinking.ms) })}>
      <ThinkingText thinking={thinking} />
    </Fold>
  );
}

/** Follows the thinking while it arrives. Its time runs until the first word of the answer. */
export function LiveThinking({ thinking, since, until }: { thinking: Pick<ChatThinking, 'text' | 'kind'>; since: number; until?: number }) {
  const { t } = useI18n();
  const seconds = useSeconds();
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (until !== undefined) return;
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { const box = end.current; if (box) box.scrollTop = box.scrollHeight; }, [thinking.text]);
  const time = seconds(Math.max(0, (until ?? now) - since));
  return (
    <Fold icon={<Brain aria-hidden="true" className={until === undefined ? 'chat-thinking-now' : undefined} />}
      label={t(until === undefined ? 'activity.thinkingFor' : 'activity.thoughtFor', { time })}>
      <ThinkingText ref={end} thinking={thinking} />
    </Fold>
  );
}

function ThinkingText({ ref, thinking }: { ref?: React.Ref<HTMLDivElement>; thinking: Pick<ChatThinking, 'text' | 'kind'> }) {
  const { t } = useI18n();
  return (
    <div>
      <p className="chat-thinking-kind">{t(thinking.kind === 'summary' ? 'activity.isSummary' : 'activity.isFull')}</p>
      {/* Plain words only: thinking never becomes links, images or HTML. */}
      <div ref={ref} className="chat-thinking-text" tabIndex={0} role="group" aria-label={t('activity.thinking')}>{plainLines(thinking.text).join('\n')}</div>
    </div>
  );
}

function useSeconds() {
  const { t, language } = useI18n();
  return (ms: number) => t('activity.s', { n: (ms / 1000).toLocaleString(language, { maximumFractionDigits: ms < 10_000 ? 1 : 0 }) });
}

function Fold({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="chat-activity" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{icon}<span className="truncate">{label}</span><ChevronRight aria-hidden="true" className="chat-activity-arrow" /></summary>
      {open && children}
    </details>
  );
}
