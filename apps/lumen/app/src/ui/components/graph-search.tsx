import { Search, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { cn } from '@tuturuuu/utils/format';
import { type RefObject, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useI18n } from '../i18n';
import type { GraphNode } from '../lib/graph-layout';
import { CollectionMark } from './collection-mark';
import { GraphButton, tip } from './graph-row';

const MOST = 8;

/** Records worth a look, offered before anything is typed. */
export interface SearchIdea { title: string; nodes: GraphNode[]; note: (node: GraphNode) => string | undefined }

/** Finds a record by its title and goes to it. Without `found` it is a plain search field. */
export function GraphSearch({ input, value, onChange, found, filtered, order, names, label, end, ideas, more, onPick, onClear, compact, expanded = false, onExpand }: {
  input: RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (value: string) => void;
  /** Matching records, best first. */
  found?: GraphNode[];
  /** Some records are hidden by filters. */
  filtered: boolean;
  order: string[];
  names: Map<string, string>;
  label?: string;
  /** The list lines up with the end of the field, which stands near the side of the view. */
  end?: boolean;
  ideas?: SearchIdea[];
  /** One thing to do with the ideas, under them. */
  more?: { label: string; act: () => void };
  onPick: (node: GraphNode) => void;
  onClear: () => void;
  /** In the row over the full-screen graph: an icon that opens into the field. Words in it stay when it closes by itself. */
  compact?: boolean;
  expanded?: boolean;
  onExpand?: (expanded: boolean) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  // Nothing is marked until someone moves to it or types, so Enter in an empty field does nothing.
  const [index, setIndex] = useState(-1);
  const typed = Boolean(value.trim());
  const sections: SearchIdea[] = !found ? [] : typed ? [{ title: '', nodes: found.slice(0, MOST), note: (node) => names.get(node.collectionId) }] : ideas?.filter((idea) => idea.nodes.length) ?? [];
  const list = sections.flatMap((section) => section.nodes);
  const shown = open && Boolean(found) && (typed || list.length > 0);
  useEffect(() => { if (shown && index >= 0) document.getElementById(`${id}-${index}`)?.scrollIntoView({ block: 'nearest' }); }, [shown, index, id]);
  const button = useRef<HTMLButtonElement>(null);
  const expand = () => { flushSync(() => onExpand?.(true)); input.current?.focus(); };
  const collapse = () => {
    flushSync(() => { onChange(''); setIndex(-1); setOpen(false); onExpand?.(false); });
    button.current?.focus();
  };
  const pick = (node?: GraphNode) => {
    if (!node) return;
    setOpen(false);
    setIndex(-1);
    onExpand?.(false);
    onPick(node);
  };
  return (<>
    {compact && !expanded && <GraphButton ref={button} compact label={typed ? `${t('graph.find')}: ${value.trim()}` : t('graph.find')} data-tip={`${t('graph.find')} (/)`} variant={typed ? 'secondary' : 'ghost'}
      className={cn(typed && '@min-[56rem]:hidden')} onClick={expand}><Search aria-hidden="true" /></GraphButton>}
    <div className={cn('relative min-w-28 flex-1', compact ? 'min-w-0 @min-[40rem]:w-52 @min-[40rem]:flex-none' : 'sm:w-40 sm:flex-none xl:w-56', compact && !expanded && (typed ? '@max-[56rem]:hidden' : 'hidden'))}
      onFocus={compact ? () => onExpand?.(true) : undefined}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); onExpand?.(false); } }}>
      <Search className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-2.5 size-4 text-muted-foreground" aria-hidden="true" />
      <Input ref={input} type="search" value={value} placeholder={label ?? t('app.find')} aria-label={label ?? t('graph.find')} className={cn('pl-8', compact && 'h-8 border-0 bg-transparent pr-8 shadow-none dark:bg-transparent [&::-webkit-search-cancel-button]:hidden')} autoComplete="off"
        {...(found && {
          role: 'combobox', 'aria-expanded': shown && list.length > 0, 'aria-controls': `${id}-list`, 'aria-autocomplete': 'list' as const,
          'aria-activedescendant': shown && list[index] ? `${id}-${index}` : undefined,
        })}
        onFocus={() => setOpen(true)}
        onChange={(event) => { onChange(event.target.value); setIndex(event.target.value.trim() ? 0 : -1); setOpen(true); }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
          if (event.key === 'Escape' && compact) collapse();
          else if (event.key === 'Escape' && (shown || value)) {
            // The first press closes the list and clears the words; the next one belongs to the page.
            onChange('');
            setIndex(-1);
            setOpen(false);
          } else if (!found) return;
          else if (step && list.length) {
            setOpen(true);
            if (shown) setIndex(index < 0 ? step > 0 ? 0 : list.length - 1 : (index + step + list.length) % list.length);
          } else if (event.key === 'Enter' && !event.repeat && shown && list[index]) pick(list[index]);
          else return;
          event.preventDefault();
          event.stopPropagation();
        }} />
      {compact && <Button type="button" variant="ghost" size="icon" className="absolute top-0.5 right-0.5 size-7" aria-label={t('graph.closeSearch')} {...tip(true, t('graph.closeSearch'))} onClick={collapse}
        onKeyDown={(event) => { if (event.key === 'Escape') { collapse(); event.preventDefault(); event.stopPropagation(); } }}><X aria-hidden="true" /></Button>}
      {shown && (
        <div className={cn('absolute top-full z-20 mt-1 w-max min-w-[max(100%,16rem)] max-w-[min(26rem,calc(100vw-2rem))] rounded-(--radius-popover) border bg-popover p-(--popover-padding) text-popover-foreground shadow-md', end ? 'right-0 max-sm:max-w-[calc(100vw-5.5rem)]' : 'left-0')}
          onMouseDown={(event) => event.preventDefault()}>
          <div id={`${id}-list`} role="listbox" aria-label={t('graph.results')} className={cn('overflow-y-auto overscroll-contain', end && 'max-h-[min(26rem,45dvh)]')}>
            {sections.map(({ title, nodes, note }, section) => {
              const before = sections.slice(0, section).reduce((sum, item) => sum + item.nodes.length, 0);
              return (
                <div key={title} role={title ? 'group' : 'presentation'} aria-label={title || undefined} className={cn(section > 0 && 'mt-1 border-t pt-1')}>
                  {title && <div aria-hidden="true" className="px-2 py-1 text-muted-foreground text-xs">{title}</div>}
                  {nodes.map((node, offset) => {
                    const at = before + offset;
                    return (
                      <div key={node.id} id={`${id}-${at}`} role="option" aria-selected={at === index} onPointerMove={() => setIndex(at)} onClick={() => pick(node)}
                        className={cn('flex cursor-pointer items-center gap-2 rounded-(--radius-inner) px-2 py-1.5 text-sm', at === index && 'bg-accent text-accent-foreground')}>
                        <CollectionMark order={order} id={node.collectionId} />
                        <span className="line-clamp-2 min-w-0 flex-1 break-words" title={node.title}>{node.title || t('records.untitled')}</span>
                        <span className="max-w-24 shrink-0 truncate text-muted-foreground text-xs tabular-nums">{note(node)}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          {!typed && more && <Button type="button" size="sm" variant="ghost" className="mt-1 w-full justify-start px-2" onClick={() => { setOpen(false); more.act(); }}>{more.label}</Button>}
          {!list.length && <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5 text-muted-foreground text-sm">
            <span role="status">{t(filtered ? 'graph.noMatchFiltered' : 'graph.noMatch')}</span>
            {filtered && <Button size="sm" variant="outline" className="h-7" onClick={onClear}>{t('graph.clearFilters')}</Button>}
          </div>}
        </div>
      )}
    </div>
  </>);
}
