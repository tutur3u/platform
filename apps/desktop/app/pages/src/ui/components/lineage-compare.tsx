import { useRef, useState } from 'react';
import { plainStart } from '../../domain/plain-text';
import type { FieldEvidence } from '../../data/history-types';
import type { RawDetail, Review } from '../../data/raw-types';
import { useI18n } from '../i18n';
import type { Collection, RecordData } from '../types';
import { useValueText } from './field-value';
import { VisualJson } from './visual-json';
import { Markdown } from './markdown';

export function LineageCompare({ raw, review, collection, previous, layout }: {
  raw: RawDetail; review?: Review; collection?: Collection; previous?: RecordData; layout: 'raw' | 'processed' | 'compare';
}) {
  const { t, language, fieldLabel } = useI18n();
  const valueText = useValueText();
  const [selected, setSelected] = useState<string>();
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
  const text = raw.text ?? '';
  const displayLabel = (field: Collection['fields'][number]) => review?.lens.labels?.[field.key] ?? fieldLabel(collection!, field);
  const spans = Object.entries(review?.fields ?? {}).flatMap(([key, { start, end }]) =>
    start === undefined || end === undefined || start < 0 || start >= end || end > text.length
      ? [] : [{ key, start, end }])
    .sort((a, b) => (a.end - a.start) - (b.end - b.start));
  const boundaries = [...new Set([0, text.length, ...spans.flatMap(({ start, end }) => [start, end])])].sort((a, b) => a - b);
  const rawRegions = useRef(new Map<string, HTMLButtonElement>());
  const lastSegment = useRef<number | undefined>(undefined);
  function selectField(key: string) {
    setSelected(key);
    document.getElementById(`processed-${key}`)?.scrollIntoView({ block: 'nearest' });
  }
  const parts = boundaries.slice(0, -1).map((start, i) => {
    const end = boundaries[i + 1]!;
    const content = text.slice(start, end);
    const keys = spans.filter((span) => span.start <= start && span.end >= end).map(({ key }) => key);
    if (!keys.length) return content;
    const active = selected !== undefined && keys.includes(selected);
    const primary = keys[0]!;
    const label = (key: string) => {
      const field = collection?.fields.find((item) => item.key === key);
      return field && collection ? displayLabel(field) : key;
    };
    return (
      <button type="button" key={start} aria-pressed={active}
        ref={(node) => {
          if (node) {
            for (const key of keys) if (!rawRegions.current.has(key)) rawRegions.current.set(key, node);
            return () => {
              for (const key of keys) if (rawRegions.current.get(key) === node) rawRegions.current.delete(key);
            };
          }
        }}
        title={keys.map(label).join(' · ')}
        className={`inline rounded-sm text-left underline decoration-dotted underline-offset-2 ${active ? 'bg-info/15 ring-1 ring-info' : 'bg-warning/10'}`}
        onFocus={() => setSelected((current) => current && keys.includes(current) ? current : primary)}
        onMouseEnter={() => setSelected((current) => current && keys.includes(current) ? current : primary)}
        onClick={() => {
          const index = keys.indexOf(selected ?? '');
          selectField(keys[(lastSegment.current === start ? index + 1 : Math.max(0, index)) % keys.length]!);
          lastSegment.current = start;
        }}>
        {content}
      </button>
    );
  });
  let rawJson: unknown;
  if (raw.input.mime === 'application/json' && (layout === 'raw' || !spans.length)) {
    try { rawJson = JSON.parse(text); } catch { /* The extracted text may be a partial document. */ }
  }
  const metric = (value: number | null | undefined) => value == null ? t('data.scoreUnknown') : percent.format(value);
  const show = (field: Collection['fields'][number], value: RecordData[string] | undefined, most = 2_000) => {
    const words = valueText(collection, field, value);
    return (field.type === 'longtext' ? plainStart(words, most) : words) || '—';
  };
  function displayField(field: Collection['fields'][number], evidence?: FieldEvidence) {
    const value = review?.data[field.key];
    const changed = previous !== undefined && previous[field.key] !== value;
    return (
      <div key={field.key} id={`processed-${field.key}`}
        className={`space-y-1 rounded-lg border p-2.5 ${selected === field.key ? 'border-info bg-info/5' : 'bg-card'} ${(evidence?.relevance ?? 1) < 0.5 ? 'text-muted-foreground' : ''}`}>
        <button type="button" className="block max-w-full truncate text-left text-xs font-semibold underline-offset-2 hover:underline"
          title={displayLabel(field)}
          onFocus={() => setSelected(field.key)} onMouseEnter={() => setSelected(field.key)} onClick={() => {
            lastSegment.current = undefined;
            setSelected(field.key);
            rawRegions.current.get(field.key)?.scrollIntoView({ block: 'nearest' });
          }}>
          {displayLabel(field)}
        </button>
        {changed && <p className="text-muted-foreground text-xs line-through">{show(field, previous?.[field.key], 300)}</p>}
        {field.type === 'longtext' && value ? <Markdown text={String(value)} record /> : <p className="break-words text-sm">{show(field, value)}</p>}
        <p className="text-muted-foreground text-xs tabular-nums">
          {t('data.confidence', { value: metric(evidence?.confidence) })} · {t('data.relevance', { value: metric(evidence?.relevance) })}
        </p>
      </div>
    );
  }
  return (
    <div className={`grid min-w-0 gap-4 ${layout === 'compare' ? 'md:grid-cols-2' : ''}`}>
      {layout !== 'processed' && <section className="min-w-0 space-y-2">
        <h3 className="font-semibold text-sm">{t('data.rawInput')}</h3>
        {rawJson !== undefined ? <VisualJson value={rawJson} /> : (
          <div className="min-w-0 whitespace-pre-wrap break-words rounded-lg border bg-card p-3 text-sm">
            {text ? parts : t('data.noExtract')}
          </div>
        )}
      </section>}
      {layout !== 'raw' && <section className="min-w-0 space-y-2">
        <h3 className="font-semibold text-sm">{t('data.processedFields')}</h3>
        {review && collection ? collection.fields.map((field) => displayField(field, review.fields[field.key])) :
          <p className="text-muted-foreground text-sm">{t('data.noVersions')}</p>}
      </section>}
    </div>
  );
}
