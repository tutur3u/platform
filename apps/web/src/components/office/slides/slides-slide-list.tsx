'use client';

import { Presentation } from '@tuturuuu/icons';
import { Empty } from '@tuturuuu/ui/empty';
import { cn } from '@tuturuuu/utils/format';
import { type KeyboardEvent, useRef } from 'react';
import { SlidesSlideFrame } from './slides-slide-frame';
import type {
  SlidesDeckSlide,
  SlidesSlideListLabels,
  SlidesSlideRenderer,
} from './types';

export interface SlidesSlideListProps {
  slides: readonly SlidesDeckSlide[];
  selectedIndex: number;
  onSelectedIndexChange: (index: number) => void;
  renderSlide: SlidesSlideRenderer;
  labels: SlidesSlideListLabels;
  orientation?: 'vertical' | 'horizontal';
  className?: string;
}

/** Controlled slide picker with thumbnails and arrow, Home and End keys. */
export function SlidesSlideList({
  slides,
  selectedIndex,
  onSelectedIndexChange,
  renderSlide,
  labels,
  orientation = 'vertical',
  className,
}: SlidesSlideListProps) {
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const vertical = orientation === 'vertical';

  if (slides.length === 0) {
    return (
      <nav aria-label={labels.label} className={className}>
        <Empty
          compact
          dashed
          icon={Presentation}
          title={labels.emptyTitle}
          description={labels.emptyDescription}
        />
      </nav>
    );
  }

  function move(index: number) {
    const next = Math.min(Math.max(index, 0), slides.length - 1);
    onSelectedIndexChange(next);
    itemRefs.current[next]?.focus();
  }

  function handleKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number
  ) {
    const previousKey = vertical ? 'ArrowUp' : 'ArrowLeft';
    const nextKey = vertical ? 'ArrowDown' : 'ArrowRight';
    const target =
      event.key === previousKey
        ? index - 1
        : event.key === nextKey
          ? index + 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? slides.length - 1
              : undefined;
    if (target === undefined) return;
    event.preventDefault();
    move(target);
  }

  return (
    <nav aria-label={labels.label} className={cn('min-h-0 min-w-0', className)}>
      <ol
        className={cn(
          'flex gap-3 p-1',
          vertical
            ? 'flex-col overflow-y-auto'
            : 'snap-x flex-row overflow-x-auto'
        )}
      >
        {slides.map((slide, index) => {
          const selected = index === selectedIndex;
          const position = labels.slidePosition(index + 1, slides.length);
          return (
            // Slides have no stable id; position is their identity in a deck.
            <li
              key={index}
              className={cn(
                'flex gap-2',
                vertical ? 'flex-row' : 'w-40 shrink-0 snap-start flex-col'
              )}
            >
              <span
                aria-hidden
                className="w-5 shrink-0 pt-1 text-right text-muted-foreground text-xs tabular-nums"
              >
                {index + 1}
              </span>
              <button
                ref={(node) => {
                  itemRefs.current[index] = node;
                }}
                type="button"
                aria-label={position}
                aria-current={selected ? 'true' : undefined}
                tabIndex={selected ? 0 : -1}
                onClick={() => onSelectedIndexChange(index)}
                onKeyDown={(event) => handleKeyDown(event, index)}
                className={cn(
                  'w-full min-w-0 rounded-lg outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                  selected && 'ring-2 ring-primary'
                )}
              >
                <SlidesSlideFrame className="pointer-events-none">
                  {renderSlide(slide, { index, surface: 'thumbnail' })}
                </SlidesSlideFrame>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
