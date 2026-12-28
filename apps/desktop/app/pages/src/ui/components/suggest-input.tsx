import { Input } from '@tuturuuu/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { type ComponentProps, useId, useState } from 'react';
import { fold } from '../lib/graph-filter';

/** A text field that offers words used before. Any other text can be typed. */
export function SuggestInput({ options, value, onValueChange, onKeyDown, onBlur, ...input }: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'list' | 'role'> & {
  options: readonly string[]; value: string; onValueChange: (value: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const needle = fold(value.trim());
  // A finished word offers the others, so it can be swapped for one of them.
  const found = options.filter((option) => !needle || options.includes(value) || fold(option).includes(needle));
  const shown = open && found.length > 0;
  const close = () => { setOpen(false); setActive(-1); };
  const pick = (option: string) => { onValueChange(option); close(); };
  return (
    <Popover open={shown} onOpenChange={(next) => { if (!next) close(); }}>
      <PopoverAnchor asChild>
        <Input {...input} type="text" role="combobox" autoComplete="off" aria-expanded={shown} aria-autocomplete="list" aria-controls={shown ? id : undefined}
          aria-activedescendant={shown && active >= 0 ? `${id}-${active}` : undefined} value={value}
          onChange={(event) => { onValueChange(event.target.value); setOpen(true); setActive(-1); }}
          onClick={() => setOpen(true)} onBlur={(event) => { close(); onBlur?.(event); }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              if (!shown) setOpen(true);
              if (found.length) setActive((active + (event.key === 'ArrowDown' ? 1 : active < 0 ? 0 : -1) + found.length) % found.length);
            } else if (shown && event.key === 'Enter' && found[active] !== undefined) { event.preventDefault(); pick(found[active]); }
            else if (shown && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
            else onKeyDown?.(event);
          }} />
      </PopoverAnchor>
      <PopoverContent align="start" collisionPadding={8} className="max-h-60 w-(--radix-popover-trigger-width) min-w-44 overflow-y-auto p-1"
        onOpenAutoFocus={(event) => event.preventDefault()} onCloseAutoFocus={(event) => event.preventDefault()}>
        <div role="listbox" id={id} aria-label={input['aria-label']}>
          {found.map((option, index) => (
            // The field keeps the focus, so the words are chosen with a press or the arrow keys.
            <div key={option} role="option" id={`${id}-${index}`} aria-selected={index === active} ref={index === active ? (item) => item?.scrollIntoView({ block: 'nearest' }) : undefined}
              onMouseDown={(event) => event.preventDefault()} onClick={() => pick(option)}
              className={cn('cursor-pointer truncate rounded-sm px-2 py-1.5 text-sm hover:bg-accent hover:text-accent-foreground', index === active && 'bg-accent text-accent-foreground')}>{option}</div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
