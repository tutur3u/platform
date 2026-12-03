'use client';

import type { Editor } from '@tiptap/react';
import {
  CodeXml,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Pilcrow,
  Quote,
  Table,
} from '@tuturuuu/icons';
import { Popover, PopoverAnchor, PopoverContent } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  filterSlashCommands,
  runSlashCommand,
  type SlashCommandId,
  type SlashQuery,
  slashQueryAt,
} from './slash-command';
import { useToolbarLabel } from './toolbar-labels';

const ICONS: Record<SlashCommandId, typeof Pilcrow> = {
  paragraph: Pilcrow,
  'heading-1': Heading1,
  'heading-2': Heading2,
  'heading-3': Heading3,
  'bullet-list': List,
  'ordered-list': ListOrdered,
  'task-list': ListTodo,
  blockquote: Quote,
  'code-block': CodeXml,
  table: Table,
  divider: Minus,
};

/**
 * Typing "/" opens a block menu at the caret. Focus stays in the editor:
 * arrows move the highlight, Enter or Tab inserts, Escape dismisses.
 */
export function SlashMenu({ editor }: { editor: Editor }) {
  const label = useToolbarLabel();
  const listId = useId();
  const [slash, setSlash] = useState<SlashQuery | null>(null);
  const [active, setActive] = useState(0);
  const dismissed = useRef<number | null>(null);
  const items = useMemo(
    () => (slash ? filterSlashCommands(slash.query, label) : []),
    [slash, label]
  );
  const open = slash !== null;

  useEffect(() => {
    const sync = () => {
      const next = editor.isEditable ? slashQueryAt(editor) : null;
      if (next && dismissed.current === next.from) return setSlash(null);
      if (!next) dismissed.current = null;
      setSlash((current) =>
        current?.from === next?.from &&
        current?.to === next?.to &&
        current?.query === next?.query
          ? current
          : next
      );
    };
    const close = () => setSlash(null);
    editor.on('transaction', sync);
    editor.on('blur', close);
    return () => {
      editor.off('transaction', sync);
      editor.off('blur', close);
    };
  }, [editor]);

  useEffect(() => setActive(0), [slash?.query]);

  const latest = useRef({ slash, items, active });
  latest.current = { slash, items, active };
  useEffect(() => {
    if (!open) return;
    const dom = editor.view.dom;
    const onKeyDown = (event: KeyboardEvent) => {
      const { slash: current, items: list, active: index } = latest.current;
      if (!current) return;
      if (event.key === 'Escape') {
        dismissed.current = current.from;
        setSlash(null);
      } else if (!list.length) {
        return;
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive((index + step + list.length) % list.length);
      } else if (event.key === 'Enter' || event.key === 'Tab') {
        const id = list[index];
        if (id) runSlashCommand(editor, id, current);
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    };
    dom.addEventListener('keydown', onKeyDown, true);
    dom.setAttribute('aria-controls', listId);
    dom.setAttribute('aria-expanded', 'true');
    return () => {
      dom.removeEventListener('keydown', onKeyDown, true);
      dom.removeAttribute('aria-controls');
      dom.removeAttribute('aria-expanded');
      dom.removeAttribute('aria-activedescendant');
    };
  }, [editor, listId, open]);

  useEffect(() => {
    if (!open) return;
    const id = items[active];
    if (id) {
      editor.view.dom.setAttribute('aria-activedescendant', `${listId}-${id}`);
      document
        .getElementById(`${listId}-${id}`)
        ?.scrollIntoView?.({ block: 'nearest' });
    } else editor.view.dom.removeAttribute('aria-activedescendant');
  }, [active, editor, items, listId, open]);

  const anchor = useMemo(
    () => ({
      getBoundingClientRect: () => {
        if (!slash || editor.isDestroyed) return new DOMRect();
        const { left, top, bottom } = editor.view.coordsAtPos(slash.from);
        return new DOMRect(left, top, 0, bottom - top);
      },
    }),
    [editor, slash]
  );

  return (
    <Popover open={open}>
      <PopoverAnchor virtualRef={{ current: anchor }} />
      <PopoverContent
        align="start"
        className="w-64 p-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={() => setSlash(null)}
        onInteractOutside={() => setSlash(null)}
      >
        <div
          id={listId}
          role="listbox"
          aria-label={label('slash-menu')}
          className="max-h-72 overflow-y-auto"
        >
          {items.length ? (
            items.map((id, index) => {
              const Icon = ICONS[id];
              return (
                <div
                  key={id}
                  id={`${listId}-${id}`}
                  role="option"
                  aria-selected={index === active}
                  tabIndex={-1}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => slash && runSlashCommand(editor, id, slash)}
                  className={cn(
                    'flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm',
                    index === active && 'bg-accent text-accent-foreground'
                  )}
                >
                  <Icon
                    className="size-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  {label(id)}
                </div>
              );
            })
          ) : (
            <p className="px-2 py-1.5 text-muted-foreground text-sm">
              {label('slash-empty')}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
