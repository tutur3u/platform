import { useHotkey } from '@tanstack/react-hotkeys';
import { ArrowLeft, ArrowRightLeft, ChevronDown, ChevronUp, Copy, CopyPlus, MessageSquarePlus, MoreHorizontal, Sparkles, Trash2, Wand2, Waypoints } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { Link, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { recordTrail } from '../lib/record-trail';
import type { useRecordActions } from '../lib/use-record-actions';
import { useNew } from '../new-things';
import { chatAbout } from '../window-chat';
import type { Collection, LinkedRecord, StoredRecord } from '../types';
import { EraseRecord } from './erase-record';
import { RecordFrame, useNarrowFrame } from './record-frame';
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

/** A record of a dataset over its table, with previous and next in the table's order. */
export function RecordPanel({
  collection,
  record,
  onClose,
  previous,
  next,
  onNavigate,
  onLinked,
  onTag,
  actions,
  recordActions,
  graph,
  extra,
}: {
  collection: Collection;
  /** None while the panel is closed. */
  record?: StoredRecord;
  onClose: () => void;
  previous?: string;
  next?: string;
  onNavigate: (id: string) => void;
  /** Opens a connected record. Without it, the record opens in its own collection. */
  onLinked?: (id: string) => void;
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
  const close = () => { recordTrail.clear(); onClose(); };
  return (
    <RecordFrame open={Boolean(record)} onClose={close}>
      {record && <OpenRecord key={record.id} {...{ collection, record, previous, next, onNavigate, onLinked, onTag, actions, recordActions, graph, extra }} onClose={close} />}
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
  const more = useRef<HTMLButtonElement>(null);
  /** Chosen in the menu, for once the keyboard is back at its button. */
  const about = useRef(false);
  const narrow = useNarrowFrame();
  const { choosing, thing } = useNew();
  // A form for something new can be open over this record.
  const making = choosing || Boolean(thing);
  useHotkey('J', () => next && step(next), { enabled: Boolean(next) && !erasing && !making, ignoreInputs: true });
  useHotkey('K', () => previous && step(previous), { enabled: Boolean(previous) && !erasing && !making, ignoreInputs: true });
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
            <Button ref={more} variant="ghost" size="icon" className="size-8" aria-label={t('records.actions')}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56" onCloseAutoFocus={(event) => {
            if (!about.current) return;
            about.current = false;
            event.preventDefault();
            more.current?.focus({ preventScroll: true });
            chatAbout({ type: 'record', id: record.id });
          }}>
            <DropdownMenuItem onSelect={() => { about.current = true; }}><MessageSquarePlus />{t('about.do')}</DropdownMenuItem>
            <DropdownMenuSeparator />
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
