import { useState } from 'react';
import type { EvaluationResult } from '../../retrieval/benchmark';
import { methods, type Method, type Suite } from '../../retrieval/types';
import { useI18n } from '../i18n';

export function BenchmarkResults({ suite, results, k }: {
  suite: Suite; results: Partial<Record<Method, EvaluationResult>>; k: number;
}) {
  const { t, language } = useI18n();
  const [detail, select] = useState<Method>('outline');
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 });
  const decimal = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  const active = results[detail];
  const label = (method: Method) => method === 'classic' ? t('retrieval.baseline') : t(`retrieval.${method}`);
  return <div className="min-w-0 space-y-4 p-4 text-sm">
    <p className="text-muted-foreground">{t('retrieval.compare', { k })}</p>
    <div className="overflow-x-auto">
      <table className="w-full text-right text-xs tabular-nums">
        <caption className="sr-only">{suite.name}</caption>
        <thead><tr><th scope="col" className="text-left">{t('retrieval.method')}</th>
          {methods.map(m => <th scope="col" key={m} className="p-2">{label(m)}</th>)}
        </tr></thead>
        <tbody>
          {(['hitRate', 'recall', 'mrr', 'evidenceRate', 'abstentionRate', 'buildMs', 'p50Ms', 'p95Ms'] as const).map(key =>
            <tr className="border-t" key={key}>
              <th scope="row" className="py-2 text-left font-medium">{t(`retrieval.${key}`)}</th>
              {methods.map(m => {
                const value = results[m]?.[key];
                return <td className="p-2" key={m}>{value === undefined ? '…' : value === null ? '—'
                  : key.endsWith('Ms') || key === 'mrr' ? decimal.format(value) : percent.format(value)}</td>;
              })}
            </tr>)}
        </tbody>
      </table>
    </div>
    <details><summary className="cursor-pointer font-medium">{t('retrieval.scoring')}</summary>
      <p className="mt-2 text-muted-foreground">{t('retrieval.help')}</p>
    </details>
    <label className="flex flex-wrap items-center gap-2">{t('retrieval.inspect')}
      <select className="rounded-md border bg-background p-2" value={detail} onChange={e => select(e.target.value as Method)}>
        {methods.map(m => <option key={m} value={m}>{label(m)}</option>)}
      </select>
    </label>
    {active?.cases.map(({ hits, pass, ms }, i) => {
      const item = suite.cases[i]!;
      return <details key={detail + i} className="border-t pt-2 wrap-anywhere">
        <summary className="cursor-pointer">
          <strong className={pass ? 'text-primary' : 'text-destructive'}>{t(pass ? 'retrieval.pass' : 'retrieval.miss')}</strong>
          {' · '}{item.question}
        </summary>
        <p className="my-2 text-muted-foreground">{t('retrieval.expected')} {item.expected.join(', ') || t('retrieval.none')} · {decimal.format(ms)} ms</p>
        {item.evidence && <p className="mb-2">{t('retrieval.quote')} “{item.evidence}”</p>}
        {!hits.length && <p>{t('retrieval.none')}</p>}
        {hits.map((hit, index) => <article key={hit.id} className="mb-3 rounded-md bg-muted p-3">
          <h4 className="font-medium">{index + 1}. {hit.id} · {hit.path.join(' › ')}</h4>
          <p className="mt-1 whitespace-pre-wrap text-muted-foreground text-xs">{hit.excerpt}</p>
        </article>)}
      </details>;
    })}
  </div>;
}
