import { useMutation, useQuery } from '@tanstack/react-query';
import { useDebouncedValue } from '@tanstack/react-pacer';
import { ChartArea, ChartColumn, ChartLine, ChartPie, Plus, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@tuturuuu/ui/command';
import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Textarea } from '@tuturuuu/ui/textarea';
import { type ComponentType, type KeyboardEvent, lazy, type ReactNode, Suspense, useId, useRef, useState } from 'react';
import { RAW_MAX_BYTES, type RawInput } from '../../../data/raw-types';
import { useI18n } from '../../i18n';
import { api } from '../../api';
import { type Block, type BlockOf, MOST, TONES } from '../../lib/entry/block';
import { dayOrder, readWhen } from '../../lib/entry/when';
import { CHARTS } from '../../lib/entry/views';
import { fileBase64 } from '../../lib/import-files';
import { titlesQuery } from '../../queries';
import { TONE_ICONS } from './block-kinds';
import { BlockPreview, chartKind, toneOf } from './block-view';
import { useEntryPlace } from './context';
import { LiveForm } from './live-form';

const InnerPage = lazy(() => import('../../routes/notes/page-editor').then((page) => ({ default: page.InnerPage })));
const CHART_ICONS = { bar: ChartColumn, line: ChartLine, area: ChartArea, pie: ChartPie };
const FIELD = 'h-8 min-w-0 px-2 text-sm';

type FormProps<K extends Block['kind']> = { block: BlockOf<K>; onChange: (block: BlockOf<K>) => void };
const replace = <T,>(rows: T[], at: number, row: T) => rows.map((item, index) => index === at ? row : item);
const without = <T,>(rows: T[], at: number) => rows.filter((_, index) => index !== at);

/** Everything about one block, edited in place. Its text is written for the person and never shown here. */
export function BlockForm({ block, onChange }: { block: Block; onChange: (block: Block) => void }) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="space-y-3">
      <Input id={id} data-first aria-label={t('entry.title')} placeholder={t('entry.title')} value={block.title} className={`${FIELD} font-semibold`} onChange={(event) => onChange({ ...block, title: event.target.value })} />
      <Fields block={block} onChange={onChange} />
    </div>
  );
}

function Fields({ block, onChange }: { block: Block; onChange: (block: Block) => void }) {
  switch (block.kind) {
    case 'timeline': return <TimelineForm block={block} onChange={onChange} />;
    case 'chart': return <ChartForm block={block} onChange={onChange} />;
    case 'callout': return <CalloutForm block={block} onChange={onChange} />;
    case 'facts': return <FactsForm block={block} onChange={onChange} />;
    case 'progress': return <ProgressForm block={block} onChange={onChange} />;
    case 'links': return <LinksForm block={block} onChange={onChange} />;
    case 'file': return <FileForm block={block} onChange={onChange} />;
    case 'section': return <SectionForm block={block} onChange={onChange} />;
    case 'records': case 'number': case 'upcoming': return <LiveForm block={block} onChange={onChange} />;
  }
}

/** One of a few looks, as buttons with an icon. */
function Choice<T extends string>({ label, value, items, onChange }: { label: string; value: T; items: { id: T; label: string; icon: ComponentType<{ className?: string }> }[]; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-0.5">
      {items.map(({ id, label: name, icon: Icon }) => (
        <Button key={id} type="button" size="icon" variant={id === value ? 'secondary' : 'ghost'} className="size-8" aria-pressed={id === value} aria-label={name} title={name} onClick={() => onChange(id)}><Icon className="size-4" /></Button>
      ))}
    </div>
  );
}

/** Rows with their own way out, and one more on Enter in the last one. */
function Rows({ count, most, onAdd, onRemove, children }: { count: number; most: number; onAdd: () => void; onRemove: (at: number) => void; children: (at: number) => ReactNode }) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const focus = (at: number) => requestAnimationFrame(() => box.current?.querySelectorAll<HTMLElement>('[data-row]')[at]?.querySelector<HTMLElement>('input, textarea')?.focus());
  const add = () => { onAdd(); focus(count); };
  const enter = (event: KeyboardEvent, at: number) => {
    if (event.key !== 'Enter' || event.metaKey || event.ctrlKey || event.shiftKey || event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    if (at === count - 1 && count < most) add(); else focus(at + 1);
  };
  return (
    <div ref={box} className="space-y-1.5">
      {Array.from({ length: count }, (_, at) => (
        <div key={at} data-row className="flex items-start gap-1.5" onKeyDown={(event) => enter(event, at)}>
          {children(at)}
          <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0 text-muted-foreground" aria-label={t('entry.rowOut', { n: at + 1 })} title={t('entry.rowOut', { n: at + 1 })}
            onClick={() => { onRemove(at); if (count > 1) focus(Math.max(0, at - 1)); }}><X aria-hidden="true" className="size-4" /></Button>
        </div>
      ))}
      {count < most && <Button type="button" size="sm" variant="ghost" className="h-7 text-muted-foreground" onClick={add}><Plus aria-hidden="true" />{t('entry.row')}</Button>}
    </div>
  );
}

function TimelineForm({ block, onChange }: FormProps<'timeline'>) {
  const { t } = useI18n();
  const order = dayOrder(block.rows.flatMap((row) => [row.date, row.text]));
  const change = (at: number, part: Partial<BlockOf<'timeline'>['rows'][number]>) => onChange({ ...block, rows: replace(block.rows, at, { ...block.rows[at]!, ...part }) });
  // A block from a long list is edited part by part.
  const [shown, setShown] = useState(40);
  const rows = Math.min(shown, block.rows.length);
  return <>
    <Rows count={rows} most={MOST.timeline} onAdd={() => { setShown(block.rows.length + 1); onChange({ ...block, rows: [...block.rows, { date: '', text: '' }] }); }} onRemove={(at) => onChange({ ...block, rows: without(block.rows, at) })}>
      {(at) => {
        const row = block.rows[at]!;
        const unread = Boolean(row.date.trim()) && readWhen(row.date, order)?.text.trim() !== row.date.trim();
        return (
          <div className="grid min-w-0 flex-1 gap-1.5 sm:grid-cols-[9.5rem_minmax(0,1fr)]">
            <Input aria-label={t('entry.date')} aria-invalid={unread || undefined} title={unread ? t('entry.dateUnread') : undefined} placeholder={t('entry.dateHint')} value={row.date} className={FIELD} onChange={(event) => change(at, { date: event.target.value })} />
            <Textarea aria-label={t('entry.what')} placeholder={t('entry.what')} value={row.text} rows={1} className="entry-field min-h-8 px-2 py-1.5 text-sm" onChange={(event) => change(at, { text: event.target.value })} />
          </div>
        );
      }}
    </Rows>
    {rows < block.rows.length && <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setShown(shown + 40)}>{t('entry.more', { n: Math.min(40, block.rows.length - rows) })}</Button>}
  </>;
}

function ChartForm({ block, onChange }: FormProps<'chart'>) {
  const { t } = useI18n();
  const columns = block.head.length;
  const setCell = (row: number, column: number, value: string) => onChange({ ...block, rows: replace(block.rows, row, replace(block.rows[row]!, column, value)) });
  const small = 'h-8 min-w-24 rounded-none border-0 px-2 text-sm shadow-none focus-visible:ring-2 focus-visible:ring-inset';
  return (
    <div className="space-y-3">
      <Choice label={t('entry.type')} value={chartKind(block)} items={CHARTS.map((id) => ({ id, label: t(`entry.view.${id}`), icon: CHART_ICONS[id] }))} onChange={(type) => onChange({ ...block, options: { ...block.options, type } })} />
      <BlockPreview block={block} />
      <div className="overflow-x-auto">
        <table className="entry-grid">
          <thead><tr>
            {block.head.map((name, at) => <th key={at}>
              <div className="flex items-center"><Input aria-label={t('entry.columnName', { n: at + 1 })} placeholder={at ? t('entry.value') : t('entry.label')} value={name} className={`${small} font-semibold`} onChange={(event) => onChange({ ...block, head: replace(block.head, at, event.target.value) })} />
                {columns > 2 && <Button type="button" size="icon" variant="ghost" className="size-7 shrink-0 text-muted-foreground" aria-label={t('entry.columnOut', { n: at + 1 })} title={t('entry.columnOut', { n: at + 1 })}
                  onClick={() => { const { columns: _, ...options } = block.options; onChange({ ...block, options, head: without(block.head, at), rows: block.rows.map((row) => without(row, at)) }); }}><X aria-hidden="true" className="size-3.5" /></Button>}</div>
            </th>)}
            <th>{columns < MOST.columns && <Button type="button" size="icon" variant="ghost" className="size-7 text-muted-foreground" aria-label={t('entry.column')} title={t('entry.column')} onClick={() => onChange({ ...block, head: [...block.head, ''], rows: block.rows.map((row) => [...row, '']) })}><Plus aria-hidden="true" className="size-4" /></Button>}</th>
          </tr></thead>
          <tbody>{block.rows.map((row, at) => <tr key={at}>
            {row.map((cell, column) => <td key={column}><Input aria-label={t('entry.cell', { row: at + 1, n: column + 1 })} value={cell} className={small} onChange={(event) => setCell(at, column, event.target.value)} /></td>)}
            <td><Button type="button" size="icon" variant="ghost" className="size-7 text-muted-foreground" aria-label={t('entry.rowOut', { n: at + 1 })} title={t('entry.rowOut', { n: at + 1 })} onClick={() => onChange({ ...block, rows: without(block.rows, at) })}><X aria-hidden="true" className="size-3.5" /></Button></td>
          </tr>)}</tbody>
        </table>
      </div>
      {block.rows.length < MOST.chart && <Button type="button" size="sm" variant="ghost" className="h-7 text-muted-foreground" onClick={() => onChange({ ...block, rows: [...block.rows, block.head.map(() => '')] })}><Plus aria-hidden="true" />{t('entry.row')}</Button>}
    </div>
  );
}

function Inner({ text, label, onChange }: { text: string; label: string; onChange: (text: string) => void }) {
  return <Suspense fallback={<p className="min-h-12 whitespace-pre-wrap text-sm">{text}</p>}><InnerPage value={text} label={label} onChange={onChange} /></Suspense>;
}

function CalloutForm({ block, onChange }: FormProps<'callout'>) {
  const { t } = useI18n();
  return <>
    <Choice label={t('entry.tone')} value={toneOf(block)} items={TONES.map((id) => ({ id, label: t(`entry.tone.${id}`), icon: TONE_ICONS[id] }))} onChange={(tone) => onChange({ ...block, options: { ...block.options, tone } })} />
    <Inner text={block.text} label={t('entry.text')} onChange={(text) => onChange({ ...block, text })} />
  </>;
}

function SectionForm({ block, onChange }: FormProps<'section'>) {
  const { t } = useI18n();
  const id = useId();
  return <>
    <Inner text={block.text} label={t('entry.text')} onChange={(text) => onChange({ ...block, text })} />
    <label htmlFor={id} className="flex w-fit items-center gap-2 text-sm"><Checkbox id={id} checked={block.options.open === 'yes'} onCheckedChange={(open) => { const { open: _, ...options } = block.options; onChange({ ...block, options: open === true ? { ...options, open: 'yes' } : options }); }} />{t('entry.startsOpen')}</label>
  </>;
}

function FactsForm({ block, onChange }: FormProps<'facts'>) {
  const { t } = useI18n();
  const change = (at: number, part: Partial<BlockOf<'facts'>['rows'][number]>) => onChange({ ...block, rows: replace(block.rows, at, { ...block.rows[at]!, ...part }) });
  return (
    <Rows count={block.rows.length} most={MOST.facts} onAdd={() => onChange({ ...block, rows: [...block.rows, { label: '', value: '' }] })} onRemove={(at) => onChange({ ...block, rows: without(block.rows, at) })}>
      {(at) => <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-1.5">
        <Input aria-label={t('entry.label')} placeholder={t('entry.label')} value={block.rows[at]!.label} className={FIELD} onChange={(event) => change(at, { label: event.target.value })} />
        <Input aria-label={t('entry.value')} placeholder={t('entry.value')} value={block.rows[at]!.value} className={FIELD} onChange={(event) => change(at, { value: event.target.value })} />
      </div>}
    </Rows>
  );
}

function ProgressForm({ block, onChange }: FormProps<'progress'>) {
  const { t } = useI18n();
  const change = (at: number, part: Partial<BlockOf<'progress'>['rows'][number]>) => onChange({ ...block, rows: replace(block.rows, at, { ...block.rows[at]!, ...part }) });
  return (
    <Rows count={block.rows.length} most={MOST.progress} onAdd={() => onChange({ ...block, rows: [...block.rows, { label: '', now: '', goal: '' }] })} onRemove={(at) => onChange({ ...block, rows: without(block.rows, at) })}>
      {(at) => <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] gap-1.5">
        {(['label', 'now', 'goal'] as const).map((key) => <Input key={key} aria-label={t(`entry.${key}`)} placeholder={t(`entry.${key}`)} value={block.rows[at]![key]} className={FIELD} onChange={(event) => change(at, { [key]: event.target.value })} />)}
      </div>}
    </Rows>
  );
}

function LinksForm({ block, onChange }: FormProps<'links'>) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [search] = useDebouncedValue(typed, { wait: 150 });
  const options = useQuery({ ...titlesQuery(search, undefined, 30), enabled: open });
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {block.titles.map((title, at) => (
        <span key={at} className="flex min-w-0 max-w-full items-center gap-1 rounded-md border py-0.5 pr-0.5 pl-2 text-sm"><span className="truncate">{title}</span>
          <Button type="button" size="icon" variant="ghost" className="size-6 shrink-0" aria-label={t('entry.linkOut', { name: title })} title={t('entry.linkOut', { name: title })} onClick={() => onChange({ ...block, titles: without(block.titles, at) })}><X aria-hidden="true" className="size-3.5" /></Button></span>
      ))}
      {block.titles.length < MOST.links && <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" className="h-8"><Plus aria-hidden="true" />{t('links.add')}</Button></PopoverTrigger>
        <PopoverContent className="w-72 max-w-[calc(100vw-2rem)] p-0" align="start">
          <Command label={t('links.search')} shouldFilter={false}>
            <CommandInput placeholder={t('app.find')} value={typed} onValueChange={setTyped} />
            <CommandList>
              <CommandEmpty>{t('links.none')}</CommandEmpty>
              <CommandGroup>
                {(options.data ?? []).filter((item) => item.title && !/[[\]|\n]/.test(item.title)).map((item) => (
                  <CommandItem key={item.id} value={item.id} onSelect={() => { setOpen(false); setTyped(''); if (!block.titles.includes(item.title)) onChange({ ...block, titles: [...block.titles, item.title] }); }}><span className="truncate">{item.title}</span></CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>}
    </div>
  );
}

function FileForm({ block, onChange }: FormProps<'file'>) {
  const { t, errorMessage, language } = useI18n();
  const { collection } = useEntryPlace();
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(block);
  latest.current = block;
  const [large, setLarge] = useState(false);
  const send = useMutation({
    mutationFn: async (file: File) => api<{ input: RawInput }>('/api/data/raw', { method: 'POST', body: { collectionId: collection, source: 'file', name: file.name.slice(-200), value: await fileBase64(file), locale: language } }),
    onSuccess: ({ input: stored }, file) => onChange({ ...latest.current, id: stored.id, name: file.name }),
  });
  return (
    <div className="space-y-2">
      {block.id && <BlockPreview block={block} />}
      <input ref={input} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        setLarge(file.size > RAW_MAX_BYTES);
        if (file.size <= RAW_MAX_BYTES) send.mutate(file);
      }} />
      <Button type="button" size="sm" variant="outline" disabled={!collection || send.isPending} onClick={() => input.current?.click()}>{t(send.isPending ? 'entry.sending' : block.id ? 'entry.replace' : 'entry.choose')}</Button>
      {(large || send.error) && <p role="alert" className="text-destructive text-sm">{large ? t('error.data_size') : errorMessage(send.error)}</p>}
    </div>
  );
}
