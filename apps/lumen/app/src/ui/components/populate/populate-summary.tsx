import { Copy } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { toast } from '@tuturuuu/ui/sonner';
import { ApiError } from '../../api';
import { useI18n } from '../../i18n';
import { copyText } from '../../lib/clipboard';
import type { ResearchSummary } from '../../lib/populate/analysis';
import type { StopReason } from '../../lib/populate/runner';
import { usd } from '../../model-catalog-api';
import type { Collection } from '../../types';
import { usePopulateText } from './use-populate-text';

const pct = (value: number) => `${Math.round(value * 100)}%`;

/** What a run produced and how varied it is, with a Markdown copy for notes. */
export function PopulateSummary({
  summary,
  reason,
  error,
  provider,
  model,
  collections,
}: {
  summary: ResearchSummary;
  reason: StopReason;
  error?: string;
  provider: string;
  model: string;
  collections: Map<string, Collection>;
}) {
  const { p, industry, language } = usePopulateText();
  const { t, collectionName, errorMessage } = useI18n();
  const c = summary.counts;
  const name = (id: string) => { const item = collections.get(id); return item ? collectionName(item) : id; };
  const cost = summary.costUsd === null ? p('populate.summary.costUnknown')
    : `${usd(summary.costUsd, language)}${summary.unpriced ? ` (${p('populate.summary.partlyUnpriced')})` : ''}`;
  const seconds = Math.max(1, Math.round(summary.durationMs / 1000));
  const duration = new Intl.NumberFormat(language, { style: 'unit', unit: 'second', unitDisplay: 'short' }).format(seconds);
  const lowFill = [...summary.fieldFill].sort((a, b) => a.fill - b.fill).slice(0, 4);
  const tiles = [
    { label: p('populate.summary.kept'), value: c.kept },
    { label: p('populate.summary.received'), value: c.received },
    { label: p('populate.summary.duplicates'), value: c.duplicateExisting + c.duplicateRun },
    { label: p('populate.summary.invalid'), value: c.invalid },
    { label: p('populate.summary.failed'), value: c.failedBatches },
  ];

  const markdown = () => [
    `## ${p('populate.summary')}`,
    '',
    `- ${p('populate.summary.provenance', { provider, model })}`,
    ...tiles.map((tile) => `- ${tile.label}: ${tile.value}`),
    `- ${p('populate.summary.duplicateDetail', { existing: c.duplicateExisting, run: c.duplicateRun })}`,
    `- ${p('populate.summary.vocabulary')}: ${pct(summary.vocabulary)} · ${p('populate.summary.spread')}: ${pct(summary.spread)}`,
    `- ${p('populate.summary.cost')}: ${cost} · ${p('populate.summary.duration')}: ${duration}`,
    `- ${p(`populate.reason.${reason}`)}`,
    '',
    `| ${p('populate.summary.industry')} | ${p('populate.summary.planned')} | ${p('populate.summary.kept')} |`,
    '| --- | ---: | ---: |',
    ...summary.byIndustry.map((row) => `| ${industry(row.industry).replace(/\|/g, '/')} | ${row.planned} | ${row.kept} |`),
    '',
    ...summary.byCollection.map((row) => `- ${name(row.collectionId)}: ${row.kept}`),
  ].join('\n');

  const copy = async () => {
    if (await copyText(markdown())) toast.success(p('populate.summary.copied'));
    else toast.error(t('error.clipboard'));
  };

  return (
    <section className="min-w-0 space-y-4" aria-label={p('populate.summary')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <h3 className="font-semibold">{p('populate.summary')}</h3>
          <p className="text-muted-foreground text-sm">
            {p(`populate.reason.${reason}`)}
            {error && reason !== 'complete' && reason !== 'cancelled' ? ` ${errorMessage(new ApiError(error))}` : ''}
          </p>
          <p className="truncate text-muted-foreground text-xs" title={`${provider} · ${model}`}>{p('populate.summary.provenance', { provider, model })}</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={() => void copy()}>
          <Copy aria-hidden="true" />
          {p('populate.summary.copy')}
        </Button>
      </div>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-lg border p-2.5">
            <dt className="truncate text-muted-foreground text-xs">{tile.label}</dt>
            <dd className="font-semibold text-lg tabular-nums">{tile.value}</dd>
          </div>
        ))}
      </dl>
      {c.duplicateExisting + c.duplicateRun > 0 && (
        <p className="text-muted-foreground text-xs">{p('populate.summary.duplicateDetail', { existing: c.duplicateExisting, run: c.duplicateRun })}</p>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-3">
          {([['populate.summary.vocabulary', summary.vocabulary], ['populate.summary.spread', summary.spread]] as const).map(([key, value]) => (
            <div key={key} className="space-y-1">
              <div className="flex justify-between text-sm"><span>{p(key)}</span><span className="tabular-nums">{pct(value)}</span></div>
              <Progress value={value * 100} aria-label={p(key)} />
            </div>
          ))}
          <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{p('populate.summary.cost')}</dt><dd className="tabular-nums">{cost}</dd>
            <dt className="text-muted-foreground">{p('populate.summary.duration')}</dt><dd className="tabular-nums">{duration}</dd>
          </dl>
        </div>
        <div className="space-y-2">
          <h4 className="font-medium text-sm">{p('populate.summary.coverage')}</h4>
          <ul className="space-y-1.5">
            {summary.byIndustry.map((row) => (
              <li key={row.industry} className="space-y-1">
                <div className="flex justify-between gap-2 text-sm">
                  <span className="truncate">{industry(row.industry)}</span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">{row.kept}/{row.planned}</span>
                </div>
                <Progress value={row.planned ? Math.min(100, (row.kept / row.planned) * 100) : 0} aria-label={industry(row.industry)} />
              </li>
            ))}
          </ul>
        </div>
      </div>

      {(lowFill.length > 0 || summary.byCollection.length > 1) && (
        <div className="grid gap-4 sm:grid-cols-2">
          {lowFill.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="font-medium text-sm">{p('populate.summary.fields')}</h4>
              <ul className="space-y-1 text-sm">
                {lowFill.map((row) => {
                  const choice = summary.choiceCoverage.find((item) => item.key === row.key);
                  return (
                    <li key={row.key} className="flex justify-between gap-2">
                      <span className="truncate">{row.label}</span>
                      <span className="shrink-0 text-muted-foreground tabular-nums">
                        {pct(row.fill)}{choice ? ` · ${p('populate.summary.choices', { used: choice.used, options: choice.options })}` : ''}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {summary.byCollection.length > 1 && (
            <div className="space-y-1.5">
              <h4 className="font-medium text-sm">{p('populate.summary.datasets')}</h4>
              <ul className="space-y-1 text-sm">
                {summary.byCollection.map((row) => (
                  <li key={row.collectionId} className="flex justify-between gap-2">
                    <span className="truncate">{name(row.collectionId)}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">{row.kept}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
