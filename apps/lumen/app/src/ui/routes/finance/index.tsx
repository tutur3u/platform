import { Loading } from '../../components/loading';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { useMemo, useState } from 'react';
import { LIMITS } from '../../../domain/fields';
import { useI18n } from '../../i18n';
import { recordsQuery } from '../../queries';
import { breakdown, ledger, money, totals, transactions, type Dimension, type Entry } from './ledger';

const copy = {
  en: {
    title: 'Finance', income: 'Income', expense: 'Expenses', net: 'Net', transfer: 'Transfer',
    category: 'By category', month: 'By month', other: 'Uncategorized', empty: 'No transactions yet.',
    loading: 'Loading transactions', error: 'Could not load all transactions.', retry: 'Retry',
    invalid: 'Incomplete totals. Records excluded due to invalid date, amount, currency or type',
    hint: 'All dates · Transfers appear in the list but do not affect totals.', untitled: 'Untitled',
    rows: 'Transactions', more: 'Show more',
  },
  vi: {
    title: 'Tài chính', income: 'Thu nhập', expense: 'Chi tiêu', net: 'Thu chi ròng', transfer: 'Chuyển khoản',
    category: 'Theo danh mục', month: 'Theo tháng', other: 'Chưa phân loại', empty: 'Chưa có giao dịch.',
    loading: 'Đang tải giao dịch', error: 'Không thể tải đầy đủ giao dịch.', retry: 'Thử lại',
    invalid: 'Tổng chưa đầy đủ. Số giao dịch bị loại do ngày, số tiền, tiền tệ hoặc loại không hợp lệ',
    hint: 'Mọi thời điểm · Chuyển khoản hiển thị trong danh sách và không tính vào tổng.', untitled: 'Chưa đặt tên',
    rows: 'Giao dịch', more: 'Xem thêm',
  },
};

function Summary({ entries, format }: { entries: Entry[]; format: (amount: bigint) => string }) {
  const labels = copy[useI18n().language];
  const values = totals(entries);
  return <dl className="grid gap-3 sm:grid-cols-3">
    {(['income', 'expense', 'net'] as const).map(key =>
      <div key={key} className="min-w-0 rounded-xl border bg-card p-4">
        <dt className="text-muted-foreground text-sm">{labels[key]}</dt>
        <dd className="break-words text-lg font-semibold tabular-nums">{format(values[key])}</dd>
      </div>)}
  </dl>;
}

function Bucket({ name, entries, format }: { name: string; entries: Entry[]; format: (amount: bigint) => string }) {
  const labels = copy[useI18n().language];
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(50);
  const values = totals(entries);
  return <details className="rounded-xl border bg-card" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer rounded-xl p-4 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
      <strong className="break-words">{name}</strong> · {labels.rows} ({entries.length})
      <span className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums">
        {(['income', 'expense', 'net'] as const).map(key =>
          <span key={key}><span className="text-muted-foreground">{labels[key]}</span> {format(values[key])}</span>)}
      </span>
    </summary>
    {open && <ul>
      {entries.slice(0, limit).map(({ record, date, category, kind, amount }) => {
        const { title, account, to_account, details } = record.data;
        return <li key={record.id} className="flex flex-wrap justify-between gap-2 border-t p-4 text-sm">
          <div className="min-w-0 break-words">
            <p className="font-medium">{title || labels.untitled}</p>
            <p className="text-muted-foreground">{date} · {category || labels.other}</p>
            {account || to_account ? <p>{account}{kind === 'transfer' && to_account ? <> → {to_account}</> : null}</p> : null}
            {details ? <p className="whitespace-pre-wrap">{details}</p> : null}
          </div>
          <span className="tabular-nums">{labels[kind]} · {format(kind === 'expense' ? -amount : amount)}</span>
        </li>;
      })}
    </ul>}
    {open && limit < entries.length && <Button variant="ghost" onClick={() => setLimit(limit + 50)}>{labels.more}</Button>}
  </details>;
}

export function FinanceView() {
  const { language } = useI18n();
  const labels = copy[language];
  const [dimension, setDimension] = useState<Dimension>('category');
  const query = useQuery(recordsQuery(transactions, '', LIMITS.records));
  const { groups, invalid } = useMemo(() => {
    const result = ledger(query.data?.records ?? []);
    return { groups: breakdown(result.entries, 'currency'), invalid: result.invalid };
  }, [query.data]);
  return <section className="h-full overflow-y-auto">
    <div className="mx-auto max-w-5xl space-y-5 p-5">
      <header>
        <h1 className="text-2xl font-semibold">{labels.title}</h1>
        <p className="text-sm text-muted-foreground">{labels.hint}</p>
      </header>
      {query.isPending ? <Loading srLabel={labels.loading} />
        : query.isError || query.data.records.length !== query.data.total
          ? <div role="alert">{labels.error} <Button variant="outline" onClick={() => query.refetch()}>{labels.retry}</Button></div>
          : <>
            {invalid > 0 && <p role="alert" className="text-destructive">{labels.invalid} · {invalid}</p>}
            {!query.data.total && <p>{labels.empty}</p>}
            {groups.length > 0 && <div className="flex flex-wrap gap-2">
              {(['category', 'month'] as const).map(key =>
                <Button key={key} variant={dimension === key ? 'default' : 'outline'}
                  aria-pressed={dimension === key} onClick={() => setDimension(key)}>{labels[key]}</Button>)}
            </div>}
            {groups.map(([currency, entries]) => {
              const format = money(currency, language);
              return <section key={currency} className="space-y-3">
                <h2 className="text-lg font-semibold">{currency}</h2>
                <Summary entries={entries} format={format} />
                {breakdown(entries, dimension).map(([name, rows]) =>
                  <Bucket key={dimension + name} name={name || labels.other} entries={rows} format={format} />)}
              </section>;
            })}
          </>}
    </div>
  </section>;
}
