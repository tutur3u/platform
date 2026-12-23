import { Activity, Brain, ChevronRight, ListChecks, Zap } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { memo, useState } from 'react';
import { plainText } from '../../domain/plain-text';
import type { ActivityStep, ChatActivity, ChatTurn, ThinkingMode } from '../../chat/types';
import { useI18n } from '../i18n';
import './chat-activity.css';

const modes = { standard: Zap, summary: Brain, research: ListChecks };

export function ThinkingPicker({ value, onChange, disabled }: {
  value: ThinkingMode; onChange: (mode: ThinkingMode) => void; disabled: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const Icon = modes[value];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" size="sm" variant={value === 'standard' ? 'ghost' : 'secondary'} disabled={disabled}
          className="chat-thinking" title={t(`activity.${value}Hint`)} aria-label={t('activity.mode') + ' · ' + t(`activity.${value}`)}>
          <Icon aria-hidden="true" /><span>{t(`activity.${value}`)}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-2rem)] p-1" align="center" aria-label={t('activity.mode')}>
        {(Object.keys(modes) as ThinkingMode[]).map((item) => {
          const Mark = modes[item];
          return (
            <button type="button" key={item} aria-pressed={item === value} disabled={disabled}
              className="flex w-full items-start gap-2 rounded-lg p-2 text-left text-sm hover:bg-muted aria-pressed:bg-muted"
              onClick={() => { onChange(item); setOpen(false); }}>
              <Mark className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span><strong>{t(`activity.${item}`)}</strong>
                <span className="block text-muted-foreground text-xs">{t(`activity.${item}Hint`)}</span>
              </span>
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

export function StepList({ steps }: { steps: ActivityStep[] }) {
  const { t, language } = useI18n();
  const format = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  return (
    <ol className="chat-step-list">
      {steps.map((step) => (
        <li key={step.kind}>
          <span>{t(`activity.${step.kind}`, { n: step.count ?? 0 })}</span>
          <time dateTime={`PT${step.elapsedMs / 1000}S`}>{t('activity.s', { n: format.format(step.elapsedMs / 1000) })}</time>
        </li>
      ))}
    </ol>
  );
}

export function TurnActivity({ activity, title }: { activity: ChatActivity; title?: string }) {
  const { t, language } = useI18n();
  const elapsed = (activity.steps.at(-1)?.elapsedMs ?? 0) / 1000;
  return (
    <details className="chat-activity">
      <summary>
        <ChevronRight aria-hidden="true" className="chat-activity-arrow" />
        <span className="truncate">{title || t(`activity.${activity.mode}`)}</span>
        <span>{t('activity.steps', { n: activity.steps.length })}</span>
        <span>{t('activity.s', { n: elapsed.toLocaleString(language, { maximumFractionDigits: 2 }) })}</span>
      </summary>
      <StepList steps={activity.steps} />
      {activity.reasoningTokens !== undefined && <p>{t('activity.tokens', { n: activity.reasoningTokens })}</p>}
      {activity.outline && <p><strong>{t('activity.checklist')}</strong>{activity.outline}</p>}
      {activity.summary && <p><strong>{t('activity.explanation')}</strong>{plainText(activity.summary)}</p>}
      {activity.mode === 'summary' && !activity.summary && <p>{t('activity.unavailable')}</p>}
    </details>
  );
}

/** Reads every message, so only new messages draw it again. */
export const ThreadActivity = memo(function ThreadActivity({ turns }: { turns: ChatTurn[] }) {
  const { t } = useI18n();
  const tracked = turns.filter((turn) => turn.activity);
  if (!tracked.length) return null;
  const sources = new Set(tracked.flatMap((turn) => turn.sources.map((source) => source.id)));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-9" aria-label={t('activity.title')} title={t('activity.title')}>
          <Activity aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[65dvh] w-96 max-w-[calc(100vw-2rem)] overflow-auto p-3">
        <h3 className="font-semibold text-sm">{t('activity.title')}</h3>
        <p className="my-2 text-muted-foreground text-xs">{t('activity.total', { n: tracked.length, sources: sources.size })}</p>
        {tracked.reverse().map((turn) => <TurnActivity key={turn.id} activity={turn.activity!} title={turn.question} />)}
      </PopoverContent>
    </Popover>
  );
});
