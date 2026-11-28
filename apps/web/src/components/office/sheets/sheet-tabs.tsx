'use client';

import { Plus } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { type KeyboardEvent, useRef } from 'react';
import type { SheetTab, SheetTabsLabels } from './types';

export interface SheetTabsProps {
  readonly tabs: readonly SheetTab[];
  readonly activeId: string;
  readonly onSelect: (id: string) => void;
  /** Omit to hide the add control, such as for read-only viewers. */
  readonly onAdd?: () => void;
  /** Id of the grid panel the tabs control. */
  readonly panelId?: string;
  readonly labels: SheetTabsLabels;
  readonly className?: string;
}

/** Sheet tab strip with roving focus: arrows, Home and End move between tabs. */
export function SheetTabs({
  tabs,
  activeId,
  onSelect,
  onAdd,
  panelId,
  labels,
  className,
}: SheetTabsProps) {
  const listRef = useRef<HTMLDivElement>(null);

  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1;
    const next =
      event.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    const tab = next === null ? undefined : tabs[next];
    if (!tab || next === null) return;
    event.preventDefault();
    onSelect(tab.id);
    listRef.current
      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
      [next]?.focus();
  };

  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-1 border-border border-t bg-muted/40 px-2 py-1',
        className
      )}
    >
      {onAdd ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label={labels.addSheet}
          className="size-8 shrink-0 px-0"
          onClick={onAdd}
        >
          <Plus className="size-4" aria-hidden />
        </Button>
      ) : null}
      <div
        ref={listRef}
        role="tablist"
        aria-label={labels.tabList}
        aria-orientation="horizontal"
        className="flex min-w-0 items-center gap-1 overflow-x-auto"
      >
        {tabs.map((tab, index) => {
          const selected = tab.id === activeId;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              title={tab.name}
              className={cn(
                'h-8 max-w-48 shrink-0 truncate rounded-md px-3 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                selected
                  ? 'bg-background font-medium text-foreground shadow-xs'
                  : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
              )}
              onClick={() => onSelect(tab.id)}
              onKeyDown={(event) => move(event, index)}
            >
              {tab.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
