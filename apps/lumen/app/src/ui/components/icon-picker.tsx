import { RotateCcw, Search } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { type KeyboardEvent, type ReactNode, useId, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import './icon-picker.css';
import { DATASET_ICONS, type DatasetIcon, ICON_GROUPS, searchIcons } from '../lib/dataset-icons';

const COLUMNS = 8;
const spaced = (name: string) => name.replace(/([a-z])([A-Z0-9])/g, '$1 $2');

/**
 * A searchable grid of icons. Arrow keys move between icons, Enter or a tap chooses one,
 * and the header previews the focused icon before it is chosen.
 */
export function IconPicker({ value, fallback, onChange, label, disabled, children }: {
  /** The chosen icon name, or null for the default. */
  value: string | null | undefined;
  /** The icon shown when nothing is chosen. */
  fallback: string;
  onChange: (icon: string | null) => void;
  label: string;
  disabled?: boolean;
  /** The trigger's content; the current icon by default. */
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<DatasetIcon>();
  const [focused, setFocused] = useState<string>();
  const grid = useRef<HTMLDivElement>(null);
  const searchId = useId();
  const current = DATASET_ICONS.find((item) => item.name === (value || fallback)) ?? DATASET_ICONS.find((item) => item.name === fallback)!;
  const shown = preview ?? current;
  const results = useMemo(() => searchIcons(query), [query]);
  const groups = query.trim() ? [{ group: undefined, items: results }]
    : ICON_GROUPS.map((group) => ({ group, items: results.filter((item) => item.group === group) }));

  const tabStop = results.find((item) => item.name === focused)?.name
    ?? results.find((item) => item.name === current.name)?.name ?? results[0]?.name;
  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setQuery('');
      setPreview(undefined);
      setFocused(undefined);
    }
  };
  const choose = (icon: string | null) => {
    onChange(icon === fallback ? null : icon);
    changeOpen(false);
  };
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...(grid.current?.querySelectorAll<HTMLButtonElement>('button[data-icon]') ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      // Every group starts a fresh row, including after a partially filled row.
      const rows: HTMLButtonElement[][] = [];
      for (const section of grid.current?.querySelectorAll('section') ?? []) {
        const items = [...section.querySelectorAll<HTMLButtonElement>('button[data-icon]')];
        for (let i = 0; i < items.length; i += COLUMNS) rows.push(items.slice(i, i + COLUMNS));
      }
      const row = rows.findIndex((items) => items.includes(buttons[index]!));
      if (row < 0) return;
      if (row === 0 && event.key === 'ArrowUp') return document.getElementById(searchId)?.focus();
      const column = rows[row]!.indexOf(buttons[index]!);
      const adjacent = rows[row + (event.key === 'ArrowDown' ? 1 : -1)];
      adjacent?.[Math.min(column, adjacent.length - 1)]?.focus();
      return;
    }
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons[next]?.focus();
  };

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="icon-picker-trigger" disabled={disabled}
          aria-label={label} title={label}>
          {children ?? <current.Icon aria-hidden="true" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="icon-picker" aria-label={label}
        onOpenAutoFocus={(event) => { event.preventDefault(); document.getElementById(searchId)?.focus(); }}>
        <div className="icon-picker-preview" aria-hidden="true">
          <span className="icon-picker-swatch"><shown.Icon /></span>
          <span className="min-w-0 truncate font-medium text-sm">{spaced(shown.name)}</span>
          {shown.name === fallback && <span className="text-muted-foreground text-xs">{t('icon.default')}</span>}
        </div>
        <div className="icon-picker-search">
          <Search aria-hidden="true" />
          <input id={searchId} type="search" value={query} placeholder={t('icon.search')} aria-label={t('icon.search')}
            autoComplete="off" spellCheck={false}
            onChange={(event) => { setQuery(event.target.value); setPreview(undefined); setFocused(undefined); }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                grid.current?.querySelector<HTMLButtonElement>('button[data-icon]')?.focus();
              } else if (event.key === 'Enter') {
                event.preventDefault();
                if (results[0]) choose(results[0].name);
              }
            }} />
        </div>
        <div ref={grid} className="icon-picker-grid" onKeyDown={move} onPointerLeave={() => setPreview(undefined)}>
          {results.length === 0 && <p role="status" className="p-4 text-center text-muted-foreground text-sm">{t('icon.empty')}</p>}
          {groups.map(({ group, items }) => items.length > 0 && (
            <section key={group ?? 'results'} aria-label={group ? t(`icon.group.${group}`) : t('icon.search')}>
              {group && <h3 className="icon-picker-heading">{t(`icon.group.${group}`)}</h3>}
              <div className="icon-picker-row">
                {items.map((item) => {
                  const selected = item.name === current.name;
                  const name = spaced(item.name);
                  return (
                    <button key={item.name} type="button" data-icon={item.name} aria-pressed={selected}
                      aria-label={selected ? t('icon.selected', { name }) : name} title={name}
                      tabIndex={tabStop === item.name ? 0 : -1}
                      onFocus={() => { setPreview(item); setFocused(item.name); }} onPointerEnter={() => setPreview(item)}
                      onClick={() => choose(item.name)}>
                      <item.Icon aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
        <div className="icon-picker-footer">
          <Button type="button" variant="ghost" size="sm" disabled={!value} onClick={() => choose(null)}>
            <RotateCcw aria-hidden="true" />{t('icon.reset')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
