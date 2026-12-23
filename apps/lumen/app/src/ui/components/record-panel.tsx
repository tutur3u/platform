import { useHotkey } from '@tanstack/react-hotkeys';
import { ArrowLeft, ArrowRightLeft, ChevronDown, ChevronUp, Copy, CopyPlus, MoreHorizontal, Sparkles, Trash2, Wand2, Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { Link, useNavigate } from '@tanstack/react-router';
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { recordDrafts, useRecordDraft } from '../lib/record-drafts';
import { recordTrail } from '../lib/record-trail';
import type { useRecordActions } from '../lib/use-record-actions';
import { useInvalidate } from '../queries';
import type { Collection, LinkedRecord, StoredRecord } from '../types';
import { dayOfRecord } from '../../domain/repeat';
import { listField } from '../../domain/value-lists';
import { EraseRecord } from './erase-record';
import { FieldInput } from './field-input';
import { FrameButtons, FrameDescription, FrameTitle, OVER_TITLE, RecordFrame, useNarrowFrame } from './record-frame';
import type { GraphSearch } from './graph-view';
import { RecordView } from './record-view';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './single-line-menu';
import { VisualJson } from './visual-json';

export interface RecordPanelActions {
  moreLikeThis: (record: StoredRecord) => void;
  rewrite: (record: StoredRecord) => void;
  convert: (records: StoredRecord[]) => void;
}

// Opening a record of another collection replaces the panel, and the way back has to outlive that.
let panels = 0;

/** A record of a dataset over its table, with previous and next in the table's order, or a form for a new one. */
export function RecordPanel({
  collection,
  record,
  open,
  onOpenChange,
  previous,
  next,
  onNavigate,
  onLinked,
  onCreated,
  onTag,
  actions,
  recordActions,
  graph,
  extra,
}: {
  collection: Collection;
  /** Undefined for a new record. */
  record?: StoredRecord;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  previous?: string;
  next?: string;
  onNavigate: (id: string) => void;
  /** Opens a connected record. Without it, the record opens in its own collection. */
  onLinked?: (id: string) => void;
  onCreated: (record: StoredRecord) => void;
  onTag: (tag: string) => void;
  actions: RecordPanelActions;
  recordActions: ReturnType<typeof useRecordActions>;
  /** The address part that shows this record in Graph. */
  graph?: GraphSearch;
  /** Shown above the record's summary. */
  extra?: ReactNode;
}) {
  useEffect(() => {
    panels += 1;
    return () => { panels -= 1; queueMicrotask(() => { if (!panels) recordTrail.leave(); }); };
  }, []);
  const close = () => { recordTrail.clear(); onOpenChange(false); };
  return (
    <RecordFrame open={open} onClose={close}>
      {open && (record
        ? <OpenRecord key={record.id} {...{ collection, record, previous, next, onNavigate, onLinked, onTag, actions, recordActions, graph, extra }} onClose={close} />
        : <NewRecord collection={collection} onCreated={onCreated} onClose={close} />)}
    </RecordFrame>
  );
}

function OpenRecord({ collection, record, previous, next, onNavigate, onLinked, onTag, actions, recordActions, graph, extra, onClose }: {
  record: StoredRecord; onClose: () => void;
} & Pick<Parameters<typeof RecordPanel>[0], 'collection' | 'previous' | 'next' | 'onNavigate' | 'onLinked' | 'onTag' | 'actions' | 'recordActions' | 'graph' | 'extra'>) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [showJson, setShowJson] = useState(false);
  const title = String(record.data[collection.fields[0]?.key ?? ''] ?? '');
  const [back] = useState(() => recordTrail.visit({ id: record.id, collectionId: collection.id, title }));
  const step = (id: string) => { recordTrail.step(id); onNavigate(id); };
  const follow = (target: LinkedRecord) => {
    recordTrail.follow(target.id);
    if (onLinked) onLinked(target.id);
    else void navigate({ to: '/c/$collectionId', params: { collectionId: target.collectionId }, search: { record: target.id } });
  };
  const [erasing, setErasing] = useState(false);
  const [menu, setMenu] = useState(false);
  const narrow = useNarrowFrame();
  useHotkey('J', () => next && step(next), { enabled: Boolean(next) && !erasing, ignoreInputs: true });
  useHotkey('K', () => previous && step(previous), { enabled: Boolean(previous) && !erasing, ignoreInputs: true });
  return <>
    <RecordView record={record} collection={collection} onTag={onTag} origin={extra} notes={showJson && <VisualJson value={record.data} />}
      onOpen={follow}
      back={back && <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label={t('record.back', { name: back.title || t('records.untitled') })}
        title={t('record.back', { name: back.title || t('records.untitled') })} onClick={() => follow(back)}><ArrowLeft aria-hidden="true" /></Button>}
      actions={<>
        <NavButton label={t('records.previous')} shortcut="K" disabled={!previous} onClick={() => previous && step(previous)}>
          <ChevronUp />
        </NavButton>
        <NavButton label={t('records.next')} shortcut="J" disabled={!next} onClick={() => next && step(next)}>
          <ChevronDown />
        </NavButton>
        {graph && !narrow && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button asChild variant="ghost" size="icon" className="size-8"><Link to="/graph" search={graph} aria-label={t('ex.showInGraph')}><Waypoints aria-hidden="true" /></Link></Button>
            </TooltipTrigger>
            <TooltipContent>{t('ex.showInGraph')}</TooltipContent>
          </Tooltip>
        )}
        <DropdownMenu open={menu} onOpenChange={setMenu}>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-8" aria-label={t('records.actions')}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {graph && narrow && <>
              <DropdownMenuItem onSelect={() => void navigate({ to: '/graph', search: graph })}><Waypoints />{t('ex.showInGraph')}</DropdownMenuItem>
              <DropdownMenuSeparator />
            </>}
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
            <DropdownMenuItem variant="destructive" onSelect={() => { setMenu(false); setErasing(true); }}>{t('erase.action')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </>} />
    {erasing && <EraseRecord id={record.id} title={title} onClose={() => setErasing(false)} onErased={onClose} />}
  </>;
}

function NewRecord({ collection, onCreated, onClose }: { collection: Collection; onCreated: (record: StoredRecord) => void; onClose: () => void }) {
  const { t, fieldLabel, collectionName, errorMessage } = useI18n();
  const invalidate = useInvalidate();
  const formId = useId();
  const key = `new:${collection.id}`;
  const { values } = useRecordDraft(key);
  const [saving, setSaving] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const created = await api<StoredRecord>(`/api/collections/${collection.id}/records`, { method: 'POST', body: { data: values } });
      recordDrafts.drop(key);
      toast.success(t('records.created'));
      onCreated(created);
      await invalidate();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <header className="shrink-0 space-y-2 border-b px-5 py-4">
        <div className="flex items-center gap-1">
          <div className={`mr-auto min-w-0 ${OVER_TITLE}`}><FrameDescription><span className="truncate">{collectionName(collection)}</span></FrameDescription></div>
          <FrameButtons />
        </div>
        <div className="mx-auto max-w-[48rem]"><FrameTitle>{t('records.add')}</FrameTitle></div>
      </header>
      <form id={formId} data-record-scroll="" className="min-h-0 flex-1 overflow-y-auto px-5 py-4" noValidate onSubmit={(event) => void save(event)}><div className="mx-auto max-w-[48rem] space-y-5">
        {collection.fields.map((field, index) => (
          <div key={field.key} className={field.type === 'boolean' ? 'flex items-center gap-3' : 'space-y-2'}>
            <Label htmlFor={listField(collection.id, field.key) ? undefined : `${formId}-${field.key}`} className={field.type === 'boolean' ? 'order-2' : ''}>{fieldLabel(collection, field)}</Label>
            <FieldInput id={`${formId}-${field.key}`} collection={collection} field={field} day={dayOfRecord(collection.id, values)} required={index === 0 && field.type !== 'boolean'}
              value={values[field.key] ?? null} onChange={(value) => recordDrafts.type(key, field.key, value, null)} />
          </div>
        ))}
      </div></form>
      <footer className="flex shrink-0 justify-end gap-2 border-t px-5 py-3">
        <Button type="button" variant="outline" onClick={onClose}>{t('app.close')}</Button>
        <Button type="submit" form={formId} disabled={saving}>{t('app.save')}</Button>
      </footer>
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
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" className="size-8" aria-label={label} aria-keyshortcuts={shortcut} disabled={disabled} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {label} <kbd className="ml-1 font-mono">{shortcut}</kbd>
      </TooltipContent>
    </Tooltip>
  );
}
