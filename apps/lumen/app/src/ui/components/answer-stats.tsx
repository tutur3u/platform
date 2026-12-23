import { Info } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { createContext, useContext, useEffect, useState } from 'react';
import { tokensPerSecond } from '../../chat/speed';
import type { AnswerSpeed, ChatActivity } from '../../chat/types';
import { estimateTokens } from '../../local-ai/context-room';
import type { UsageCharge } from '../../usage/types';
import { useI18n } from '../i18n';
import { useOneAtATime } from '../lib/one-at-a-time';
import { usd } from '../model-catalog-api';
import { StepList } from './chat-activity';
import { ProviderMark } from './provider-mark';
import './answer-stats.css';

function useFormats() {
  const { t, language } = useI18n();
  const count = new Intl.NumberFormat(language);
  const digits = (value: number) => value.toLocaleString(language, { maximumFractionDigits: value < 10 ? 1 : 0 });
  return { t, language, count: (value: number) => count.format(value), rate: digits, seconds: (ms: number) => t('activity.s', { n: digits(ms / 1000) }) };
}

/** The figures of one answer on a line: speed, total time and tokens written. Unknown ones are left out. */
export function useStatLine(speed: AnswerSpeed | undefined) {
  const { t, count, rate, seconds } = useFormats();
  if (!speed) return '';
  const pace = tokensPerSecond(speed);
  return [
    pace && t('stats.rate', { n: rate(pace.rate) }), seconds(speed.totalMs),
    speed.outputTokens ? t('usage.tokens', { n: count(speed.outputTokens) }) : null,
  ].filter(Boolean).join(' · ');
}

/** One small button under an answer. The model, its speed and everything else measured open from there. */
export function AnswerStats({ activity, usage, provider, model }: { activity?: ChatActivity; usage?: UsageCharge; provider: string; model: string }) {
  const { t, language, count, rate, seconds } = useFormats();
  const speed = activity?.speed;
  const line = useStatLine(speed);
  const details = useOneAtATime();
  if (!speed) return null;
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
    [t('stats.cost'), usage?.costUsd == null ? '—' : usage.costUsd === 0 ? t('stats.free') : usd(usage.costUsd, language)],
  ];
  const rows = [
    [t('stats.read'), input === undefined ? '—' : t('usage.tokens', { n: count(input) })],
    [t('stats.written'), output === undefined ? '—' : t('usage.tokens', { n: count(output) })],
    ...(activity.reasoningTokens ? [[t('stats.thinkingTokens'), t('usage.tokens', { n: count(activity.reasoningTokens) })]] : []),
  ];
  return (
    <Popover {...details}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="answer-stats size-8" aria-label={`${t('stats.title')}: ${line}`} title={line}>
          <Info aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} aria-label={t('stats.title')} className="max-h-[65dvh] w-80 max-w-[calc(100vw-2rem)] space-y-3 overflow-auto p-3 text-sm">
        <p className="flex items-center gap-2 font-medium"><ProviderMark provider={provider} size={16} /><span className="min-w-0 break-all">{model}</span></p>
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
          {rows.map(([name, value]) => <div key={name} className="flex justify-between gap-3"><dt className="text-muted-foreground">{name}</dt><dd className="tabular-nums">{value}</dd></div>)}
          {filled !== null && (
            <div>
              <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t('stats.context')}</dt>
                <dd className="tabular-nums">{t('stats.contextOf', { n: rate(filled), total: count(contextTokens!) })}</dd></div>
              <svg className="answer-stats-bar mt-1" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect data-part="rest" width="100" height="6" /><rect data-part="write" width={filled} height="6" /></svg>
            </div>
          )}
        </dl>
        <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">{t('activity.steps', { n: activity.steps.length })}</summary><StepList steps={activity.steps} /></details>
      </PopoverContent>
    </Popover>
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
