import { useDebouncedValue } from '@tanstack/react-pacer';
import { useQuery } from '@tanstack/react-query';
import { Input } from '@tuturuuu/ui/input';
import { Textarea } from '@tuturuuu/ui/textarea';
import { cn } from '@tuturuuu/utils/format';
import { type ChangeEvent, type ComponentProps, type KeyboardEvent, type SyntheticEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { oneBreak, withBreaks } from '../lib/entry/line-breaks';
import { readNames, typeNames } from '../lib/linked-names';
import { titlesQuery } from '../queries';

/** The `[[partial` being typed just before the caret, if any. */
const OPEN_LINK = /\[\[([^[\]\n|]{0,60})$/;

type Linkable = {
  value: string; onValueChange: (value: string) => void;
  /** Shows only the names of links. The value keeps them as they are written, and so does everything that is not typed over. */
  names?: boolean;
};

/**
 * A textarea that suggests record titles after `[[`. Arrow keys move, Enter or Tab
 * completes the link as `[[Title]]`, and Escape closes the list.
 */
export function WikilinkTextarea(props: Omit<ComponentProps<typeof Textarea>, 'value' | 'onChange'> & Linkable) {
  return <WikilinkField {...props} multiline />;
}

/** A one-line text input with the same `[[` suggestions; Enter submits when the list is closed. */
export function WikilinkInput(props: Omit<ComponentProps<typeof Input>, 'value' | 'onChange'> & Linkable) {
  return <WikilinkField {...(props as Omit<ComponentProps<typeof Textarea>, 'value' | 'onChange'> & Linkable)} multiline={false} />;
}

function WikilinkField({
  value: text,
  onValueChange: onText,
  multiline,
  names,
  ...props
}: Omit<ComponentProps<typeof Textarea>, 'value' | 'onChange'> & Linkable & { multiline: boolean }) {
  /** The box shows every line break as one kind. What is not typed over keeps its own. */
  const read = names ? readNames(text).text : text;
  const value = oneBreak(read);
  const { t } = useI18n();
  const listId = useId();
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const [partial, setPartial] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [search] = useDebouncedValue(partial ?? '', { wait: 120 });
  const suggestions = useQuery({ ...titlesQuery(search, undefined, 8), enabled: partial !== null });
  /** Where the caret belongs once a link that was typed or chosen shows as its name. */
  const place = useRef<number>(undefined);
  /** What the box said lately with its links, so Undo in the box brings a link back and not only its name. */
  const said = useRef(new Map<string, string>());
  useLayoutEffect(() => {
    if (place.current !== undefined) ref.current?.setSelectionRange(place.current, place.current);
    place.current = undefined;
  });
  const onValueChange = (typed: string, caret?: number, back?: boolean) => {
    if (!names) { onText(withBreaks(text, typed)); return; }
    const recent = said.current;
    recent.delete(value);
    recent.set(value, text);
    if (recent.size > 100) recent.delete(recent.keys().next().value!);
    const earlier = back ? recent.get(typed) : undefined;
    if (earlier !== undefined) { onText(earlier); return; }
    const next = typeNames(text, withBreaks(read, typed), read.includes('\r') ? undefined : caret);
    if (caret !== undefined && oneBreak(readNames(next.text).text) !== typed) place.current = read.includes('\r') ? undefined : next.caret;
    onText(next.text);
  };
  const items = partial === null ? [] : (suggestions.data ?? []).filter((item) => item.title);

  const track = (text: string, caret: number) => {
    const match = OPEN_LINK.exec(text.slice(0, caret));
    setPartial(match ? (match[1] ?? '') : null);
    setActive(0);
  };

  const complete = (title: string) => {
    const element = ref.current;
    if (!element) return;
    const caret = element.selectionStart ?? value.length;
    const before = value.slice(0, caret).replace(OPEN_LINK, `[[${title}]]`);
    const after = value.slice(caret).replace(/^[^[\]\n]*\]\]/, '');
    onValueChange(before + after, before.length);
    setPartial(null);
    if (!names) requestAnimationFrame(() => element.setSelectionRange(before.length, before.length));
  };

  type Target = HTMLTextAreaElement & HTMLInputElement;
  const caretOf = (element: Target) => element.selectionStart ?? element.value.length;
  const shared = {
    ref,
    value,
    role: 'combobox',
    'data-own-escape': items.length ? '' : undefined,
    'aria-expanded': items.length > 0,
    'aria-controls': listId,
    'aria-autocomplete': 'list' as const,
    'aria-activedescendant': items.length ? `${listId}-${active}` : undefined,
    onChange: (event: ChangeEvent<Target>) => {
      onValueChange(event.target.value, caretOf(event.target), (event.nativeEvent as InputEvent).inputType?.startsWith('history'));
      track(event.target.value, caretOf(event.target));
    },
    onSelect: (event: SyntheticEvent<Target>) => track(event.currentTarget.value, caretOf(event.currentTarget)),
    onBlur: () => setPartial(null),
    onKeyDown: (event: KeyboardEvent<Target>) => {
      if (!items.length) { props.onKeyDown?.(event); return; }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((index) => (index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
      } else if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        const item = items[active];
        if (item) complete(item.title);
      } else if (event.key === 'Escape') {
        // Closes the list, not the panel around it.
        event.preventDefault();
        event.stopPropagation();
        setPartial(null);
      }
    },
  };

  return (
    <div className="relative">
      {multiline ? (
        <Textarea {...props} {...shared} />
      ) : (
        <Input {...(props as ComponentProps<typeof Input>)} {...shared} />
      )}
      {items.length > 0 && (
        <div
          id={listId}
          role="listbox"
          aria-label={t('links.suggestions')}
          className="absolute inset-x-0 top-full z-50 mt-1 max-h-60 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {items.map((item, index) => (
            <div
              key={item.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={cn('cursor-pointer truncate rounded-sm px-2 py-1.5 text-sm', index === active && 'bg-accent text-accent-foreground')}
              onMouseDown={(event) => {
                event.preventDefault();
                complete(item.title);
              }}
            >
              {item.title}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
