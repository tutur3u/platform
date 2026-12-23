import { GripVertical, Plus, Undo2, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { addRow, cutRows, dropRow, type Edited, joinRows, joinUp, moveRow, type Row, writeRow } from '../lib/line-rows';
import { readNames } from '../lib/linked-names';
import { LinkedText } from './linked-list';
import type { NamedIn } from './name-chip';
import './line-rows.css';

const DRAG = 'application/x-lumen-row';

/**
 * A list with a row for each line: Enter adds one, Backspace at the start joins two, and the handle moves one, by dragging
 * or with the arrow keys. The text itself changes only where the person changes something.
 */
export function LineRows({ id, value, label, placeholder, disabled, place: savedIn, names, describedBy, onChange }: { id: string; value: string; label: string; placeholder: string; disabled?: boolean; onChange: (value: string) => void; /** Where the text is saved. */ place?: NamedIn;
  /** Other names, which can also be apart by a semicolon. */ names?: boolean; describedBy?: string }) {
  const { t } = useI18n();
  const [rows, setRows] = useState(() => cutRows(value, names));
  // Another window, Fill or Undo changed it. What is typed here comes back as it was given and is left alone.
  if (joinRows(rows) !== value) setRows(cutRows(value, names));
  const [gone, setGone] = useState<{ before: string; after: string }>();
  const [moved, setMoved] = useState('');
  const [target, setTarget] = useState<{ id: number; after: boolean }>();
  const dragged = useRef<number>(undefined);
  const root = useRef<HTMLDivElement>(null);
  /** Where the keyboard goes once the rows are on the page. */
  const aim = useRef<{ id: number; caret?: number }>(undefined);
  useLayoutEffect(() => {
    const to = aim.current;
    if (!to) return;
    aim.current = undefined;
    const row = root.current?.querySelector(`[data-row="${to.id}"]`);
    if (to.caret === undefined) { row?.querySelector<HTMLElement>('[data-handle]')?.focus(); return; }
    const box = row?.querySelector('textarea');
    box?.focus();
    box?.setSelectionRange(to.caret, to.caret);
  });
  const put = (next: Row[], at?: { id: number; caret?: number }) => {
    if (at) aim.current = at;
    setRows(next);
    const text = joinRows(next);
    if (text !== value) onChange(text);
  };
  const go = ({ rows: next, at }: Edited) => put(next, at);
  const shown = rows.filter(({ hidden }) => !hidden);
  const move = (row: Row, to: number, caret?: number) => {
    if (disabled || to < 0 || to >= shown.length) return;
    put(moveRow(rows, row.id, to), { id: row.id, caret });
    setMoved(t('rows.moved', { n: to + 1, total: shown.length }));
  };
  const onKey = (row: Row, index: number) => (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart: start, selectionEnd: end, value: text } = event.currentTarget;
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    if (event.nativeEvent.isComposing) return;
    if (step && event.altKey && event.shiftKey) { event.preventDefault(); move(row, index + step, start); return; }
    if (disabled || start !== end || event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return;
    if (event.key === 'Backspace' && start === 0) {
      const joined = joinUp(rows, row.id);
      if (joined) { event.preventDefault(); go(joined); }
      return;
    }
    const next = shown[index + step];
    if (!step || !next || start !== (step < 0 ? 0 : text.length)) return;
    event.preventDefault();
    aim.current = { id: next.id, caret: step < 0 ? readNames(next.raw).text.length : 0 };
    setRows([...rows]);
  };
  const remove = (row: Row) => {
    const next = dropRow(rows, row.id);
    put(next);
    setGone({ before: value, after: joinRows(next) });
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[data-undo]')?.focus());
  };
  return (
    <div ref={root} id={id} role="group" aria-label={label} aria-describedby={describedBy} className="min-w-0 space-y-1.5">
      <ul className="line-rows">
        {shown.map((row, index) => {
          const said = readNames(row.raw).text.trim();
          const place = `${label} ${index + 1}`;
          return (
            <li key={row.id} data-row={row.id} data-drop={target?.id === row.id ? (target.after ? 'after' : 'before') : undefined}
              onDragOver={(event) => {
                if (dragged.current === undefined || !event.dataTransfer.types.includes(DRAG)) return;
                event.preventDefault();
                const box = event.currentTarget.getBoundingClientRect();
                const after = event.clientY > box.top + box.height / 2;
                if (target?.id !== row.id || target.after !== after) setTarget({ id: row.id, after });
              }}
              onDrop={(event) => {
                const from = shown.findIndex((item) => item.id === dragged.current);
                if (from < 0 || !event.dataTransfer.types.includes(DRAG)) return;
                event.preventDefault();
                const slot = index + (target?.after ? 1 : 0);
                dragged.current = undefined;
                setTarget(undefined);
                if (slot !== from && slot !== from + 1) move(shown[from]!, slot > from ? slot - 1 : slot);
              }}>
              {/* Not a button: browsers do not drag buttons alike. */}
              {shown.length > 1 && <div role="button" tabIndex={disabled ? -1 : 0} data-handle="" draggable={!disabled} aria-disabled={disabled} aria-label={t('rows.move', { name: said || place })} title={t('rows.moveHint')}
                className="line-rows-handle cursor-grab"
                onKeyDown={(event) => { const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0; if (step) { event.preventDefault(); move(row, index + step); } }}
                onDragStart={(event) => {
                  dragged.current = row.id;
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData(DRAG, String(row.id));
                  const line = event.currentTarget.closest('li');
                  if (line) event.dataTransfer.setDragImage(line, 12, 12);
                }}
                onDragEnd={() => { dragged.current = undefined; setTarget(undefined); }}><GripVertical aria-hidden="true" className="size-4" /></div>}
              <LinkedText id={`${id}-${row.id}`} value={row.raw} label={place} named={place} placeholder={placeholder} disabled={disabled} place={savedIn} className="line-rows-text field-sizing-content resize-none"
                onKeyDown={onKey(row, index)} onChange={(raw) => go(writeRow(rows, row.id, raw))} />
              {(shown.length > 1 || said) && <button type="button" disabled={disabled} aria-label={t('names.remove', { name: said || place })} title={t('entry.remove')} onClick={() => remove(row)}
                className="line-rows-remove"><X aria-hidden="true" className="size-3.5" /></button>}
            </li>
          );
        })}
      </ul>
      {(value.trim() || gone?.after === value) && <div className="flex flex-wrap items-center gap-x-2">
        {value.trim() && <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-muted-foreground" disabled={disabled} aria-label={t('rows.add', { field: label })} onClick={() => go(addRow(rows))}><Plus aria-hidden="true" />{t('org.addShort')}</Button>}
        {gone && gone.after === value && <span role="status" className="flex items-center text-muted-foreground text-xs">{t('entry.removed')}
          <Button type="button" data-undo="" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled} onClick={() => { onChange(gone.before); setGone(undefined); root.current?.querySelector('textarea')?.focus(); }}><Undo2 aria-hidden="true" />{t('app.undo')}</Button></span>}
      </div>}
      <p role="status" className="sr-only">{moved}</p>
    </div>
  );
}
