import { useLensName } from './data-lens';
import { useQuery } from '@tanstack/react-query';
import { historyQuery } from '../data-api';
import { RawDetailDialog } from './raw-detail';
import { RecordHistory, RelevanceTrend } from './record-history';
import { RecordRelationshipTimeline } from './history-timeline';
import { useHotkey } from '@tanstack/react-hotkeys';
import {
  ArrowRightLeft,
  ChevronDown,
  ChevronUp,
  Copy,
  CopyPlus,
  MoreHorizontal,
  Sparkles,
  Trash2,
  Wand2,
} from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './single-line-menu';
import { Label } from '@tuturuuu/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@tuturuuu/ui/sheet';
import { toast } from '@tuturuuu/ui/sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { type FormEvent, useId, useState } from 'react';
import { api } from '../api';
import { VisualJson } from './visual-json';
import { useI18n } from '../i18n';
import { splitTags, tagField } from '../lib/records';
import type { useRecordActions } from '../lib/use-record-actions';
import { useInvalidate } from '../queries';
import type { Collection, RecordData, StoredRecord } from '../types';
import { FieldInput } from './field-input';
import { RecordLinks } from './record-links';
import { RelatedRecords } from './related-records';

export interface RecordPanelActions {
  moreLikeThis: (record: StoredRecord) => void;
  rewrite: (record: StoredRecord) => void;
  convert: (records: StoredRecord[]) => void;
}

/** A record in full, editable, with previous and next in the table's order. */
export function RecordPanel({
  collection,
  record,
  open,
  onOpenChange,
  previous,
  next,
  onNavigate,
  onCreated,
  onTag,
  actions,
  recordActions,
}: {
  collection: Collection;
  /** Undefined for a new record. */
  record?: StoredRecord;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  previous?: string;
  next?: string;
  onNavigate: (id: string) => void;
  onCreated: (record: StoredRecord) => void;
  onTag: (tag: string) => void;
  actions: RecordPanelActions;
  recordActions: ReturnType<typeof useRecordActions>;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col gap-0 p-0 sm:max-w-xl"
        // Focus the panel itself: Escape closes it at once and J/K move between records.
        // A focused header button would open its tooltip, which takes the first Escape.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        {open && (
          <PanelBody
            key={record?.id ?? 'new'}
            {...{ collection, record, previous, next, onNavigate, onCreated, onTag, actions, recordActions }}
            onClose={() => onOpenChange(false)}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function PanelBody({
  collection,
  record,
  previous,
  next,
  onNavigate,
  onCreated,
  onTag,
  actions,
  recordActions,
  onClose,
}: Omit<Parameters<typeof RecordPanel>[0], 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const { t, fieldLabel, collectionName, errorMessage } = useI18n();
  const lensName = useLensName();
  const invalidate = useInvalidate();
  const formId = useId();
  const [data, setData] = useState<RecordData>(record?.data ?? {});
  const [saving, setSaving] = useState(false);
  const tags = tagField(collection.fields);
  const title = collection.fields[0];
  const heading = record && title ? String(record.data[title.key] ?? '') : t('records.add');
  const version = useQuery({ ...historyQuery(record?.id ?? ''), enabled: Boolean(record) });
  const [showHistory, setHistory] = useState(false);
  const [showRaw, setRaw] = useState(false);
  const latest = version.data?.versions[0];
  const [showJson, setShowJson] = useState(false);
  const dirty = JSON.stringify(data) !== JSON.stringify(record?.data ?? {});

  useHotkey('J', () => next && onNavigate(next), { enabled: Boolean(next) && !dirty, ignoreInputs: true });
  useHotkey('K', () => previous && onNavigate(previous), { enabled: Boolean(previous) && !dirty, ignoreInputs: true });

  const save = async (event?: FormEvent) => {
    event?.preventDefault();
    setSaving(true);
    try {
      if (record) {
        await api(`/api/records/${record.id}`, { method: 'PUT', body: { data } });
        toast.success(t('records.saved'));
      } else {
        const created = await api<StoredRecord>(`/api/collections/${collection.id}/records`, {
          method: 'POST',
          body: { data },
        });
        toast.success(t('records.created'));
        onCreated(created);
      }
      await invalidate();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <SheetHeader className="border-b p-4 pr-12">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <SheetTitle className="truncate text-lg">{heading || t('records.untitled')}</SheetTitle>
            <SheetDescription>{collectionName(collection)}</SheetDescription>
          </div>
          {record && (
            <div className="flex shrink-0 items-center gap-1">
              <NavButton label={t('records.previous')} shortcut="K" disabled={!previous} onClick={() => previous && onNavigate(previous)}>
                <ChevronUp />
              </NavButton>
              <NavButton label={t('records.next')} shortcut="J" disabled={!next} onClick={() => next && onNavigate(next)}>
                <ChevronDown />
              </NavButton>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label={t('records.actions')}>
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <Copy />
                      {t('records.copyAs')}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      <DropdownMenuItem onSelect={() => void recordActions.copy([record], 'markdown')}>Markdown</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void recordActions.copy([record], 'json')}>JSON</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void recordActions.copy([record], 'text')}>
                        {t('records.plainText')}
                      </DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <DropdownMenuItem onSelect={() => void recordActions.duplicate([record])}>
                    <CopyPlus />
                    {t('records.duplicate')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setShowJson((shown) => !shown)}>
                    {t(showJson ? 'json.hide' : 'json.view')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => actions.moreLikeThis(record)}>
                    <Sparkles />
                    {t('records.moreLikeThis')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => actions.rewrite(record)}>
                    <Wand2 />
                    {t('records.rewrite')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => actions.convert([record])}>
                    <ArrowRightLeft />
                    {t('records.convert')}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => {
                      onClose();
                      void recordActions.remove([record]);
                    }}
                  >
                    <Trash2 />
                    {t('app.delete')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </div>
        {record && <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" disabled>{t('data.processed')}</Button>
          <Button size="sm" variant="outline" disabled={!latest?.rawId} onClick={() => setRaw(true)}>{t('data.raw')}</Button>
          <Button size="sm" variant="ghost" onClick={() => setHistory(true)}>{t('history.title')}</Button>
          {latest?.lens && <Badge variant="outline">{t('lens.version', { name: lensName(latest.lens), n: latest.lens.version })}</Badge>}
          {version.data && <RelevanceTrend versions={version.data.versions} />}
        </div>}
        {tags && record && splitTags(record.data[tags.key]).length > 0 && (
          <div className="flex flex-wrap gap-1 pt-1">
            {splitTags(record.data[tags.key]).map((tag) => (
              <Badge key={tag} variant="secondary" asChild>
                <button type="button" className="cursor-pointer" onClick={() => onTag(tag)}>
                  {tag}
                </button>
              </Badge>
            ))}
          </div>
        )}
      </SheetHeader>
      <form id={formId} className="flex-1 space-y-5 overflow-y-auto p-4" noValidate onSubmit={(event) => void save(event)}>
        {showJson && <VisualJson value={data} />}
        {collection.fields.map((field, index) => {
          const inputId = `${formId}-${field.key}`;
          const relevance = latest?.fields?.[field.key]?.relevance;
          const fieldName = latest?.lens?.labels?.[field.key] ?? fieldLabel(collection, field);
          return (
            <div key={field.key} className={field.type === 'boolean' ? 'flex items-center gap-3' : 'space-y-2'}>
              <Label htmlFor={inputId} className={`${field.type === 'boolean' ? 'order-2' : ''} ${(relevance ?? 1) < 0.5 ? 'text-muted-foreground' : ''}`}>
                {fieldName}
              </Label>
              {version.data && <RelevanceTrend versions={version.data.versions} field={field.key} />}
              <FieldInput
                id={inputId}
                collection={collection}
                field={field}
                required={index === 0 && field.type !== 'boolean'}
                value={data[field.key] ?? null}
                onChange={(value) => setData((current) => ({ ...current, [field.key]: value }))}
              />
            </div>
          );
        })}
        {record && <RecordLinks record={record} collection={collection} />}
        {record && <RelatedRecords record={record} />}
        {record && <RecordRelationshipTimeline record={record.id} />}
      </form>
      <SheetFooter className="flex-row justify-end gap-2 border-t p-4">
        <Button variant="outline" onClick={onClose}>
          {t('app.close')}
        </Button>
        <Button type="submit" form={formId} disabled={saving || (Boolean(record) && !dirty)}>
          {t('app.save')}
        </Button>
      </SheetFooter>
      {record && <RecordHistory id={record.id} open={showHistory} close={() => setHistory(false)} />}
      <RawDetailDialog id={showRaw ? latest?.rawId ?? undefined : undefined} recordId={record?.id} close={() => setRaw(false)} />
    </>
  );
}

function NavButton({
  label,
  shortcut,
  disabled,
  onClick,
  children,
}: {
  label: string;
  shortcut: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} aria-keyshortcuts={shortcut} disabled={disabled} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {label} <kbd className="ml-1 font-mono">{shortcut}</kbd>
      </TooltipContent>
    </Tooltip>
  );
}
