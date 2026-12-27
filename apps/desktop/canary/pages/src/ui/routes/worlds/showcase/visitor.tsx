import { Search } from '@tuturuuu/icons/lucide';
import { Input } from '@tuturuuu/ui/input';
import { useId, useRef, useState } from 'react';
import type { Language } from '../../../i18n';
import { BoothPanel } from './booth-panel';
import { type Booths, findBoxes } from './find';
import { BOXES, type Box, groundOf, HALL, placeOf } from './hall';
import { wordsIn } from './visitor-words';

const tone = (isChosen: boolean, isFound: boolean | null) =>
  isChosen
    ? 'z-10 border-primary bg-primary text-primary-foreground'
    : isFound === true
      ? 'border-primary bg-primary/15 hover:bg-primary/25'
      : isFound === false
        ? 'border-border/50 bg-transparent text-muted-foreground hover:bg-accent'
        : 'bg-card hover:bg-accent';

/**
 * The hall as a visitor sees it, drawn by the app. It follows the width of its
 * own frame and not that of the window, so the frame alone makes it a phone.
 */
export function Visitor({
  language,
  booths,
}: {
  language: Language;
  booths: Booths;
}) {
  const say = wordsIn(language);
  const [typed, setTyped] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const field = useId();
  const plan = useRef<HTMLUListElement>(null);
  const found = findBoxes(typed, say, booths);
  const box = BOXES.find(({ id }) => id === chosen);

  function close() {
    const id = chosen;
    setChosen(null);
    plan.current?.querySelector<HTMLElement>(`[data-box="${id}"]`)?.focus();
  }
  const booth = (one: Box) => {
    const label = say('booth', { number: one.number });
    const isFound = found && found.includes(one);
    return (
      <li key={one.id}>
        <button
          type="button"
          data-box={one.id}
          aria-label={isFound ? say('found', { number: one.number }) : label}
          aria-pressed={one.id === chosen}
          title={label}
          onClick={() => setChosen(one.id)}
          style={placeOf(one, groundOf(one))}
          className={`absolute flex items-center justify-center rounded-sm border font-medium text-[0.625rem] tabular-nums leading-none focus-visible:z-20 focus-visible:ring-2 focus-visible:ring-ring @2xl:text-xs ${tone(one.id === chosen, isFound)}`}
        >
          {one.number}
        </button>
      </li>
    );
  };

  return (
    <div
      lang={language}
      className="@container"
      onKeyDown={(event) => {
        // While a word is being composed, Escape belongs to the keyboard.
        if (event.nativeEvent.isComposing || event.defaultPrevented) return;
        if (event.key !== 'Escape' || !chosen) return;
        event.preventDefault();
        close();
      }}
    >
      <div className="space-y-4">
        <div className="flex flex-col gap-3 @2xl:flex-row @2xl:items-center @2xl:justify-between">
          <h2 className="font-semibold text-xl tracking-tight">
            {say('title')}
          </h2>
          <div role="search" className="relative w-full @2xl:w-80">
            <label htmlFor={field} className="sr-only">
              {say('search')}
            </label>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              id={field}
              type="search"
              value={typed}
              placeholder={say('searchHint')}
              autoComplete="off"
              className="pl-9"
              data-own-escape={typed ? '' : undefined}
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Escape' && typed) setTyped('');
                else if (event.key === 'Enter' && found?.length === 1)
                  setChosen(found[0]?.id ?? null);
                else return;
                event.preventDefault();
              }}
            />
          </div>
        </div>
        <p role="status" className="min-h-5 text-muted-foreground text-sm">
          {found &&
            (found.length
              ? say('matches', { count: found.length, total: BOXES.length })
              : say('noMatch'))}
        </p>
        <div className="grid grid-cols-1 items-start gap-4 @4xl:grid-cols-3">
          <section
            aria-label={say('map')}
            className="min-w-0 overflow-x-auto rounded-lg border bg-muted/40 @4xl:col-span-2"
          >
            {/* The least width keeps every booth large enough to press. A phone scrolls sideways. */}
            <div
              className="relative w-full min-w-140 overflow-hidden"
              style={{ aspectRatio: `${HALL.width} / ${HALL.depth}` }}
            >
              <div
                className="absolute flex items-center justify-center rounded-sm border bg-secondary font-medium text-secondary-foreground text-xs"
                style={placeOf(HALL.stage, HALL.stage)}
              >
                <span className="[writing-mode:vertical-rl]">
                  {say('stage')}
                </span>
              </div>
              <ul
                ref={plan}
                aria-label={say('booths')}
                className="absolute inset-0"
              >
                {BOXES.map(booth)}
              </ul>
              <span
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary px-2 py-0.5 font-medium text-[0.625rem] text-primary-foreground @2xl:text-xs"
                style={{
                  left: placeOf(HALL.entrance, { width: 0, depth: 0 }).left,
                  top: placeOf(HALL.entrance, { width: 0, depth: 0 }).top,
                }}
              >
                {say('entrance')}
              </span>
            </div>
          </section>
          {box && (
            <BoothPanel
              box={box}
              booth={booths.get(box.id)}
              language={language}
              say={say}
              onClose={close}
            />
          )}
        </div>
      </div>
    </div>
  );
}
