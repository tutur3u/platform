import { Disclosure, DisclosureTitle } from './disclosure';
import { createContext, useContext, useEffect, useState } from 'react';
import { tokensPerSecond } from '../../chat/speed';
import type { AnswerSpeed, ChatActivity, ChatTurn } from '../../chat/types';
import { estimateTokens } from '../../local-ai/context-room';
import type { UsageCharge as Charge } from '../../usage/types';
import { useI18n } from '../i18n';
import { finishedRows } from '../lib/step-rows';
import { spentText, usd } from '../model-catalog-api';
import { useDates } from './date-text';
import { ProviderMark } from './provider-mark';
import { StepRows } from './step-rows';
import { UsageCharge } from './usage-charge';
import './answer-stats.css';

function useFormats() {
  const { t, language } = useI18n();
  const count = new Intl.NumberFormat(language);
  const digits = (value: number) => value.toLocaleString(language, { maximumFractionDigits: value < 10 ? 1 : 0 });
  return { t, language, count: (value: number) => count.format(value), rate: digits, seconds: (ms: number) => t('activity.s', { n: digits(ms / 1000) }) };
}

/** What was read and written for one answer. */
export function TokenRows({ activity, speed }: { activity: ChatActivity; speed: AnswerSpeed }) {
  const { t, count } = useFormats();
  const rows = [
    [t('stats.read'), speed.inputTokens === undefined ? '—' : t('usage.tokens', { n: count(speed.inputTokens) })],
    // Already part of what was read, so these are never added to it.
    ...(speed.cacheReadTokens ? [[t('stats.reused'), t('usage.tokens', { n: count(speed.cacheReadTokens) })]] : []),
    ...(speed.cacheWriteTokens ? [[t('stats.kept'), t('usage.tokens', { n: count(speed.cacheWriteTokens) })]] : []),
    [t('stats.written'), speed.outputTokens === undefined ? '—' : t('usage.tokens', { n: count(speed.outputTokens) })],
    ...(activity.reasoningTokens ? [[t('stats.thinkingTokens'), t('usage.tokens', { n: count(activity.reasoningTokens) })]] : []),
  ];
  return rows.map(([name, value]) => <div key={name} className="flex justify-between gap-3"><dt className="text-muted-foreground">{name}</dt><dd className="tabular-nums">{value}</dd></div>);
}

/** Everything measured about one answer, and when it was written and first read. */
export function AnswerInfo({ turn, viewedAt }: { turn: ChatTurn; viewedAt?: number }) {
  const { t } = useI18n();
  const dates = useDates();
  const { activity, usage, provider, model, createdAt } = turn;
  return (
    <>
      <p className="flex items-center gap-2 font-medium"><ProviderMark provider={provider} size={16} /><span className="min-w-0 break-all">{model}</span></p>
      {activity?.speed ? <Measured who={turn} activity={activity} speed={activity.speed} usage={usage} /> : usage && <p><UsageCharge value={usage} /></p>}
      <p className="grid gap-0.5 text-muted-foreground text-xs tabular-nums">
        <span title={dates.exact(createdAt, 'seconds')}>{t('answer.written', { time: dates.full(createdAt, 'minutes') })}</span>
        {viewedAt !== undefined && <span title={t('conversation.viewedHint', { time: dates.exact(viewedAt, 'seconds') })}>{t('conversation.viewed', { time: dates.full(viewedAt, 'minutes') })}</span>}
      </p>
    </>
  );
}

function Measured({ who, activity, speed, usage }: { who: Pick<ChatTurn, 'provider' | 'model'>; activity: ChatActivity; speed: AnswerSpeed; usage?: Charge }) {
  const { t, language, count, rate, seconds } = useFormats();
  const pace = tokensPerSecond(speed);
  const { startMs, wordMs, totalMs, contextTokens } = speed;
  const input = speed.inputTokens;
  const output = speed.outputTokens;
  const filled = contextTokens && input !== undefined ? Math.min(100, ((input + (output ?? 0)) / contextTokens) * 100) : null;
  const parts = startMs === undefined ? [] : [
    ['read', startMs], ['think', Math.max(0, (wordMs ?? totalMs) - startMs)], ['write', Math.max(0, totalMs - (wordMs ?? totalMs))],
  ].filter(([, ms]) => Number(ms) >= 50) as ['read' | 'think' | 'write', number][];
  const tiles = [
    [t(pace?.whole ? 'stats.speedWhole' : 'stats.speed'), pace ? t('stats.rate', { n: rate(pace.rate) }) : '—'],
    [t('stats.firstWord'), wordMs === undefined ? '—' : seconds(wordMs)],
    [t('stats.total'), seconds(totalMs)],
    [t('stats.cost'), usage?.costUsd == null ? '—' : usage.costUsd === 0 ? t('stats.free') : spentText(t, usd(usage.costUsd, language), usage)],
  ];
  return (
    <>
      <dl className="grid grid-cols-2 gap-2">
        {tiles.map(([name, value]) => (
          <div key={name} className="rounded-lg bg-muted px-2.5 py-1.5">
            <dt className="text-muted-foreground text-xs">{name}</dt><dd className="font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {parts.length > 1 && (
        <div>
          <svg className="answer-stats-bar" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
            {parts.map(([kind, ms], index) => (
              <rect key={kind} data-part={kind} y="0" height="6" x={(parts.slice(0, index).reduce((sum, part) => sum + part[1], 0) / totalMs) * 100} width={Math.max(0.5, (ms / totalMs) * 100 - 0.6)} />
            ))}
          </svg>
          <ul className="mt-1 flex flex-wrap gap-x-3 text-muted-foreground text-xs tabular-nums">
            {parts.map(([kind, ms]) => <li key={kind} className="flex items-center gap-1"><span aria-hidden="true" className="answer-stats-key" data-part={kind} />{t(`stats.part.${kind}`)} {seconds(ms)}</li>)}
          </ul>
        </div>
      )}
      <dl className="space-y-1 text-xs">
        <TokenRows activity={activity} speed={speed} />
        {filled !== null && (
          <div>
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t('stats.context')}</dt>
              <dd className="tabular-nums">{t('stats.contextOf', { n: rate(filled), total: count(contextTokens!) })}</dd></div>
            <svg className="answer-stats-bar mt-1" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect data-part="rest" width="100" height="6" /><rect data-part="write" width={filled} height="6" /></svg>
          </div>
        )}
      </dl>
      <Disclosure className="text-xs"><DisclosureTitle className="cursor-pointer text-muted-foreground">{t(activity.steps.length === 1 ? 'activity.step' : 'activity.steps', { n: activity.steps.length })}</DisclosureTitle><StepRows rows={finishedRows(activity)} who={who} /></Disclosure>
    </>
  );
}

/** When the first word arrived. The page may have been left and opened again since. */
export const ReplyStart = createContext<number | undefined>(undefined);

/** Shown while words arrive. Servers count tokens only at the end, so this is an estimate and says so. */
export function LiveStats({ text }: { text: string }) {
  const { t, rate, seconds } = useFormats();
  const start = useContext(ReplyStart);
  const [shown] = useState(() => performance.now());
  const [now, setNow] = useState(shown);
  const began = start ?? shown;
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const ms = now - began;
  if (ms < 900) return null;
  return <p className="chat-foot chat-foot-note tabular-nums" aria-hidden="true">≈ {t('stats.rate', { n: rate(estimateTokens(text) / (ms / 1000)) })} · {seconds(ms)}</p>;
}
