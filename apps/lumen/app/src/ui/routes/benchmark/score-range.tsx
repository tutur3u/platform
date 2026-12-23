import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import type { BenchmarkEntry } from '../../../benchmark/published';
import { useI18n } from '../../i18n';

const at = (share: number) => `${(share * 100).toFixed(2)}%`;

/** A score as a dot inside the band where the true one probably lies, on a line from 0 to 100%. */
export function ScoreRange({ entry: { result, range } }: { entry: BenchmarkEntry }) {
  const { t, language } = useI18n();
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
  const total = result.cases * result.runs;
  const words = t('bench.scoreOf', { right: result.right, total, score: percent.format(range.share), low: percent.format(range.low), high: percent.format(range.high) });
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={words} tabIndex={0} className="flex min-h-8 w-full min-w-0 items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <svg aria-hidden="true" className="h-4 w-0 min-w-12 flex-1 overflow-visible">
            <rect x="0" y="7" width="100%" height="2" rx="1" fill="var(--muted-foreground)" opacity="0.25" />
            <rect x={at(range.low)} y="4" width={at(range.high - range.low)} height="8" rx="4" fill="var(--chart-1)" opacity="0.3" />
            <circle cx={at(range.share)} cy="8" r="5" fill="var(--chart-1)" stroke="var(--card)" strokeWidth="2" />
          </svg>
          <span className="w-24 shrink-0 whitespace-nowrap text-right tabular-nums">
            <strong className="font-semibold">{percent.format(range.share)}</strong>{' '}
            <span className="text-muted-foreground text-xs">{Math.round(range.low * 100)}–{Math.round(range.high * 100)}</span>
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{words}</TooltipContent>
    </Tooltip>
  );
}
