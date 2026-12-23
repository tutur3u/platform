import { LoadingWord } from './loading';
import { ChevronLeft, ChevronRight, ListChecks, MessageSquareText, ScanSearch } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useMemo, useState } from 'react';
import { useOpenChat } from '../chat-api';
import { useI18n } from '../i18n';
import { fieldCoverage, RESEARCH_CHAT_LIMIT, researchProfile, researchScope } from '../lib/research-profile';
import type { Collection, StoredRecord } from '../types';
import { ResearchDistribution, ResearchRange, ShareBar, shareFormatter } from './research-distribution';

interface ResearchProps {
  collection: Collection;
  visible: StoredRecord[];
  selected: StoredRecord[];
  filtered: boolean;
  partial: boolean;
  scope: 'visible' | 'selected';
  onScope: (scope: 'visible' | 'selected') => void;
  onSelect: (records: StoredRecord[]) => void;
  onOpen: (record: StoredRecord) => void;
}

export function ResearchPanel({
  collection, visible, selected, filtered, partial, scope, onScope, onSelect, onOpen,
}: ResearchProps) {
  const { t, language, fieldLabel, errorMessage } = useI18n();
  const [fieldKey, setFieldKey] = useState<string>();
  const [opening, setOpening] = useState(false);
  const openChat = useOpenChat();
  const fields = collection.fields;
  const field = fields.find((f) => f.key === fieldKey)
    ?? fields.find((f) => f.type === 'number' || f.type === 'choice' || f.type === 'boolean')
    ?? fields[0]!;
  const rows = scope === 'selected' ? selected : visible;
  const coverage = useMemo(() => fieldCoverage(fields, rows), [fields, rows]);
  const profile = useMemo(() => researchProfile([field], rows)[0]!, [field, rows]);
  const other = useMemo(() => {
    if (scope !== 'selected' || !selected.length || selected.length === visible.length) return;
    const ids = new Set(selected.map((record) => record.id));
    return researchProfile([field], visible.filter((record) => !ids.has(record.id)))[0];
  }, [scope, field, selected, visible]);
  const percent = shareFormatter(language);
  const count = (n: number) => n.toLocaleString(language);
  const select = (matches: StoredRecord[]) => {
    onSelect(matches);
    onScope('selected');
  };

  const draft = async () => {
    const target = researchScope(rows);
    if (!target || opening) return;
    setOpening(true);
    const prompt = !profile.present ? 'research.missingQuestion'
      : field.type === 'number' ? 'research.numericQuestion' : 'research.question';
    const question = t(prompt, { field: field.key, n: rows.length });
    try {
      await openChat(target, t('research.thread', { n: count(rows.length) }), question);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setOpening(false);
    }
  };

  return (
    <section aria-label={t('research.analyze')} className="@container min-w-0 rounded-2xl border bg-card text-card-foreground text-sm shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <div role="group" aria-label={t('research.scope')} data-segments="" className="flex max-w-full flex-wrap gap-1 bg-muted">
          {(['visible', 'selected'] as const).map((key) => (
            <Button type="button" size="sm" variant={scope === key ? 'outline' : 'ghost'} key={key}
              aria-pressed={scope === key} onClick={() => onScope(key)}
              disabled={key === 'selected' && !selected.length && scope !== key}>
              {t(key === 'visible' ? 'research.visible' : 'research.selected')}
              <span className="tabular-nums">{count(key === 'visible' ? visible.length : selected.length)}</span>
            </Button>
          ))}
        </div>
        <span className="text-muted-foreground text-xs">
          {t(partial ? 'research.partial' : filtered ? 'research.filtered' : 'research.complete')}
        </span>
        {scope === 'selected' && rows.length > 0 && (
          <ResearchInspector rows={rows} onOpen={onOpen} />
        )}
      </div>
      {rows.length === 0 ? <p role="status" className="p-4 text-muted-foreground">{t('research.noSelection')}</p> : (
        <>
          <div className="grid @2xl:grid-cols-[minmax(12rem,28%)_minmax(0,1fr)]">
            <div className="min-w-0 border-b p-2 @2xl:border-r @2xl:border-b-0">
              <h3 className="px-2 pb-1 font-semibold text-muted-foreground text-xs">{t('research.coverage')}</h3>
              <div className="max-h-32 space-y-0.5 overflow-y-auto @2xl:max-h-64">
                {coverage.map(({ field: item, present }) => {
                  const label = fieldLabel(collection, item);
                  return (
                    <button key={item.key} type="button" aria-pressed={field === item} onClick={() => setFieldKey(item.key)}
                      className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-xl px-2 py-1.5 text-left hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-accent-foreground">
                      <span className="truncate" title={label}>{label}</span>
                      <span className="text-xs tabular-nums">{percent(present, rows.length)}</span>
                      <span className="col-span-2"><ShareBar count={present} total={rows.length} /></span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="min-w-0 space-y-2 p-3 @2xl:px-4">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1" aria-live="polite">
                <h3 className="min-w-0 font-bold text-base [overflow-wrap:anywhere]">{fieldLabel(collection, field)}</h3>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {t('research.summary', { present: count(profile.present), n: count(rows.length), distinct: count(profile.distinct) })}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {(['missing', 'repeats'] as const).map((key) => (
                  <Button key={key} type="button" variant="outline" size="sm" disabled={!profile[key].length}
                    onClick={() => select(profile[key])}>
                    <ListChecks aria-hidden="true" />
                    {t(key === 'missing' ? 'research.missing' : 'research.repeated', { n: count(profile[key].length) })}
                  </Button>
                ))}
              </div>
              {field.type === 'number' ? (
                <ResearchRange profile={profile} other={other} />
              ) : (
                <ResearchDistribution collection={collection} profile={profile} other={other} select={select} />
              )}
              {other && (
                <p className="text-muted-foreground text-xs tabular-nums">
                  {t('research.otherCoverage', { n: count(other.present), total: count(visible.length - selected.length), distinct: count(other.distinct) })}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2">
            <p className="min-w-0 flex-1 basis-56 text-muted-foreground text-xs">
              {rows.length > RESEARCH_CHAT_LIMIT
                ? t('research.limit', { n: RESEARCH_CHAT_LIMIT })
                : t('research.review')}
            </p>
            <Button type="button" size="sm" onClick={() => void draft()} disabled={opening || rows.length > RESEARCH_CHAT_LIMIT}>
              <MessageSquareText aria-hidden="true" />
              {opening ? <LoadingWord /> : t('research.draft', { n: count(rows.length) })}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

function ResearchInspector({ rows, onOpen }: Pick<ResearchProps, 'onOpen'> & { rows: StoredRecord[] }) {
  const { t } = useI18n();
  const [id, setId] = useState<string>();
  const index = Math.max(0, rows.findIndex((row) => row.id === id));
  return (
    <div className="flex items-center gap-1 @2xl:ml-auto">
      <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('records.previous')}
        disabled={!index} onClick={() => setId(rows[index - 1]?.id)}><ChevronLeft aria-hidden="true" /></Button>
      <Button type="button" size="sm" variant="secondary" onClick={() => onOpen(rows[index]!)}>
        <ScanSearch aria-hidden="true" />
        <span aria-live="polite" className="tabular-nums">{t('research.inspect', { i: index + 1, n: rows.length })}</span>
      </Button>
      <Button type="button" size="icon" variant="ghost" className="size-8" aria-label={t('records.next')}
        disabled={index === rows.length - 1} onClick={() => setId(rows[index + 1]?.id)}><ChevronRight aria-hidden="true" /></Button>
    </div>
  );
}
