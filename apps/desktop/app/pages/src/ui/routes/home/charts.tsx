import type { Overview } from '../../../mind/types';
import { useI18n } from '../../i18n';

/** Links between every pair of datasets. Darker cells have more. */
export function Flows({ flows, names, onOpen }: { flows: Overview['flows']; names: Map<string, string>; onOpen?: (collectionId: string) => void }) {
  const { t } = useI18n();
  const weight = new Map<string, number>();
  for (const { source, target, count } of flows) for (const id of new Set([source, target])) weight.set(id, (weight.get(id) ?? 0) + count);
  const ids = [...weight].filter(([id]) => names.has(id)).sort((a, b) => b[1] - a[1]).slice(0, 9).map(([id]) => id);
  const count = (a: string, b: string) => flows.find((flow) => (flow.source === a && flow.target === b) || (flow.source === b && flow.target === a))?.count ?? 0;
  const peak = Math.max(1, ...flows.map((flow) => flow.count));
  if (!ids.length) return <p className="text-muted-foreground text-sm">{t('mind.none')}</p>;
  return (
    <div className="overflow-x-auto overflow-y-hidden">
      <table className="w-full table-fixed border-separate border-spacing-0.5 text-xs">
        <thead><tr><td className="w-28" />{ids.map((id) => <th key={id} scope="col" className="h-16 min-w-9 align-bottom font-normal text-muted-foreground">
          <span className="line-clamp-3 break-words" title={names.get(id)}>{names.get(id)}</span></th>)}</tr></thead>
        <tbody>
          {ids.map((row, index) => (
            <tr key={row}>
              <th scope="row" className="truncate pr-2 text-right font-normal text-muted-foreground" title={names.get(row)}>
                {onOpen ? <button type="button" className="max-w-full truncate hover:underline" onClick={() => onOpen(row)}>{names.get(row)}</button> : names.get(row)}
              </th>
              {ids.map((column, place) => {
                const n = count(row, column);
                if (place > index) return <td key={column} />;
                return <td key={column} title={t('home.flowCell', { a: names.get(row) ?? '', b: names.get(column) ?? '', n })}
                  className="h-9 rounded text-center text-foreground tabular-nums"
                  style={{ background: n ? `color-mix(in oklab, var(--chart-1) ${Math.round(12 + Math.sqrt(n / peak) * 43)}%, var(--card))` : 'var(--muted)' }}>{n || ''}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
