import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react';
import { tileFor } from '../../routes/apps/arrow-keys';

/** Pictures to choose one from. Tab stops at one of them, and the arrow keys go to the others. */
export function Choices<Id extends string>({
  label,
  ids,
  chosen,
  className,
  onChoose,
  children,
  beside,
}: {
  /** What is chosen here, for screen readers. */
  label: string;
  ids: readonly Id[];
  chosen: Id | null;
  className?: string;
  onChoose: (id: Id) => void;
  /** The picture and its name. */
  children: (id: Id, isChosen: boolean) => ReactNode;
  /** A menu of its own beside a choice. */
  beside?: (id: Id, tabIndex: number | undefined) => ReactNode;
}) {
  const [reached, setReached] = useState<Id | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const stop =
    reached && ids.includes(reached)
      ? reached
      : chosen && ids.includes(chosen)
        ? chosen
        : ids[0];
  const move = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    const all = [
      ...(list.current?.querySelectorAll<HTMLElement>('[data-choice]') ?? []),
    ];
    const from = all.indexOf(event.target as HTMLElement);
    const to =
      from < 0
        ? null
        : tileFor(
            event.key,
            all.map((each) => each.getBoundingClientRect()),
            from
          );
    if (to === null) return;
    event.preventDefault();
    all[to]?.focus();
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would bring its own frame.
    <div
      ref={list}
      role="group"
      aria-label={label}
      className={className}
      onKeyDown={move}
    >
      {ids.map((id) => {
        const tabIndex = id === stop ? undefined : -1;
        return (
          <div
            key={id}
            className="relative min-w-0"
            onFocus={() => setReached(id)}
          >
            <button
              type="button"
              data-choice={id}
              tabIndex={tabIndex}
              aria-pressed={id === chosen}
              onClick={() => {
                if (id !== chosen) onChoose(id);
              }}
              className="group/choice block w-full rounded-[14px] outline-none"
            >
              {children(id, id === chosen)}
            </button>
            {beside?.(id, tabIndex)}
          </div>
        );
      })}
    </div>
  );
}
