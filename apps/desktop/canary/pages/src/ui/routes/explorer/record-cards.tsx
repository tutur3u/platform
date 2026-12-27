import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { cn } from '@tuturuuu/utils/format';
import { type ReactNode, useState } from 'react';
import { RowMenuButton } from '../../components/record-menu';
import { GroupToggle, type ListGroup, moveBetweenRows } from '../../components/virtual-table';
import { useI18n } from '../../i18n';
import { settles } from '../../lib/list-motion';

/** Cards drawn at first, and added with each Show more. */
const SLICE = 120;

export interface CardContent {
  id: string;
  title: string;
  icon?: ReactNode;
  text?: string;
  synthetic?: boolean;
  /** Badges and short values under the text. */
  details?: ReactNode;
  footer?: ReactNode;
  /** How deep it stands below what it is part of, for a list of one column. */
  depth?: number;
}
const INDENT = [undefined, 'max-sm:ml-5', 'max-sm:ml-10', 'max-sm:ml-14'];

/** The same records as the table, as cards that fit a phone. */
export function RecordCards<Row>({ rows, groups, onToggle, card, onOpen, activeId, highlighted, selection, fill, label }: {
  rows: Row[]; groups?: ListGroup<Row>[]; onToggle?: (key: string) => void;
  card: (row: Row) => CardContent;
  onOpen: (row: Row) => void;
  activeId?: string;
  highlighted?: Set<string>;
  selection?: { has: (id: string) => boolean; set: (id: string, on: boolean) => void };
  /** As in the table: these cards scroll, or the page does. */
  fill: boolean;
  label: string;
}) {
  const { t } = useI18n();
  const [most, setMost] = useState(SLICE);
  let left = most;
  const take = (list: Row[]) => {
    const part = list.slice(0, Math.max(0, left));
    left -= part.length;
    return part;
  };
  const list = (part: Row[]) => (
    <ul ref={settles} className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3">
      {part.map((row) => {
        const { id, title, icon, text, synthetic, details, footer, depth = 0 } = card(row);
        return (
          <li key={id} data-record-row={id} data-focus-frame="" className={cn('group relative flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-3 hover:border-ring',
            highlighted?.has(id) && 'bg-primary/5', activeId === id && 'border-ring', selection?.has(id) && 'border-primary bg-accent', INDENT[Math.min(depth, INDENT.length - 1)])}>
            <div className="flex min-w-0 items-start gap-2">
              {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
              {/* The title's button covers the card, so all of it opens the record. */}
              <button type="button" onClick={() => onOpen(row)} title={title}
                className="row-title line-clamp-2 min-w-0 flex-1 text-left font-medium text-sm leading-5 outline-none [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-lg">{title || t('records.untitled')}</button>
              <RowMenuButton id={id} title={title} className="-my-1" />
              {selection && <Checkbox className="relative z-1 mt-0.5 shrink-0" aria-label={t('ex.selectNamed', { name: title || t('records.untitled') })} checked={selection.has(id)}
                onCheckedChange={(on) => selection.set(id, on === true)} />}
            </div>
            {text && <p className="line-clamp-2 text-muted-foreground text-sm [overflow-wrap:anywhere]">{text}</p>}
            {(details || synthetic) && <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">{details}
              {synthetic && <Badge variant="outline" className="text-muted-foreground">{t('populate.synthetic')}</Badge>}</div>}
            {footer && <div className="mt-auto flex min-w-0 items-center gap-2 text-muted-foreground text-xs">{footer}</div>}
          </li>
        );
      })}
    </ul>
  );
  const total = groups ? groups.reduce((sum, group) => sum + (group.open ? group.rows.length : 0), 0) : rows.length;
  return (
    // The negative margin leaves room for focus rings inside the scrolling box.
    <div ref={settles} role="group" data-keeps-scroll={fill ? '' : undefined} aria-label={label} onKeyDown={moveBetweenRows} className={cn('space-y-4', fill && '-m-1 min-h-0 overflow-y-auto p-1 pb-16')}>
      {groups ? groups.map((group) => {
        const part = group.open ? take(group.rows) : [];
        return <section key={group.key} aria-label={group.label} className="space-y-2">
          <h3 className="font-medium"><GroupToggle group={group} onToggle={() => onToggle?.(group.key)} /></h3>
          {part.length > 0 && list(part)}
        </section>;
      }) : list(take(rows))}
      {total > most && <Button variant="outline" size="sm" className="w-full" onClick={() => setMost(most + SLICE)}>{t('ex.showMore', { n: Math.min(SLICE, total - most) })}</Button>}
    </div>
  );
}
