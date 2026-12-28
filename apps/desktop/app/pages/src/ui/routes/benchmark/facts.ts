import type { BenchmarkResult } from '../../../benchmark/format';
import type { BenchmarkEntry } from '../../../benchmark/published';
import { filesize } from '../../components/local-job-progress';
import { useI18n } from '../../i18n';

const EFFORTS = ['off', 'low', 'medium', 'high'] as const;

export type Figures = ReturnType<typeof useFigures>;

/** The figures of a run as words. What was not measured says so. */
export function useFigures() {
  const { t, language } = useI18n();
  const number = (value: number, digits = 0) => new Intl.NumberFormat(language, { maximumFractionDigits: digits }).format(value);
  const unknown = t('bench.unmeasured');
  const or = <T,>(value: T | null, show: (value: T) => string) => value === null ? unknown : show(value);
  const usd = (value: number) => new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', maximumFractionDigits: value < 1 ? 4 : 2 }).format(value);
  const seconds = (value: number) => new Intl.NumberFormat(language, { style: 'unit', unit: 'second', unitDisplay: 'narrow', maximumFractionDigits: value < 10 ? 1 : 0 }).format(value);
  /** Two digits that mean something: what 100 answers cost is worked out from fewer. */
  const about = (value: number) => new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 8 }).format(Number(value.toPrecision(2)));
  const percent = (value: number) => new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(value);
  return {
    number, unknown, or, usd, about, percent,
    score: ({ result: { right, cases, runs }, range }: BenchmarkEntry) => t('bench.scoreOf', { right, total: cases * runs, score: percent(range.share), low: percent(range.low), high: percent(range.high) }),
    firstWord: ({ firstWordSeconds }: BenchmarkResult) => or(firstWordSeconds, seconds),
    speed: ({ tokensPerSecond }: BenchmarkResult) => or(tokensPerSecond, (n) => t('bench.speedValue', { n: number(n, n < 10 ? 1 : 0) })),
    /** A closed model has no memory to measure, so there is nothing to say. */
    memory: ({ memory, model }: BenchmarkResult) => model.open ? or(memory.peakBytes, (n) => filesize(n, language)) : '—',
    load: ({ memory }: BenchmarkResult) => or(memory.loadBytes, (n) => filesize(n, language)),
    cost: ({ cost, cases, runs, model }: BenchmarkResult) => model.open ? t('bench.costNone') : or(cost, ({ usd: spent }) => about(spent / (cases * runs) * 100)),
    reasoning: ({ settings: { reasoning } }: BenchmarkResult) => { const known = EFFORTS.find((item) => item === reasoning); return known ? t(`bench.d.reasoning.${known}`) : reasoning ?? t('bench.d.default'); },
    /** Where the speed comes from. Always shown with it. */
    where: ({ computer, engine, model }: BenchmarkResult) => computer ? t('bench.computer', { kind: computer.kind, chip: computer.chip, memory: computer.memoryGb })
      : t('bench.maker', { name: model.maker ?? engine.name }),
  };
}
