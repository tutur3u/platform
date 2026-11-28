'use client';

import { Empty } from '@tuturuuu/ui/empty';
import { cn } from '@tuturuuu/utils/format';
import { type KeyboardEvent, useId } from 'react';
import { clampIndex } from './slides-editor';
import { SlidesPresenterControls } from './slides-presenter-controls';
import { SlidesPresenterTimer } from './slides-presenter-timer';
import { SlidesSlidePreview } from './slides-slide-preview';
import { SlidesSpeakerNotes } from './slides-speaker-notes';
import type {
  SlidesDeckSlide,
  SlidesPresenterLabels,
  SlidesSlideRenderer,
} from './types';
import type { SlidesPresenterTimerController } from './use-slides-presenter-timer';

export interface SlidesPresenterProps {
  slides: readonly SlidesDeckSlide[];
  index: number;
  onIndexChange: (index: number) => void;
  renderSlide: SlidesSlideRenderer;
  /** Timer state and actions, e.g. from `useSlidesPresenterTimer`. */
  timer: SlidesPresenterTimerController;
  labels: SlidesPresenterLabels;
  onExit?: () => void;
  className?: string;
}

const nextKeys = new Set(['ArrowRight', 'ArrowDown', 'PageDown', ' ']);
const previousKeys = new Set(['ArrowLeft', 'ArrowUp', 'PageUp']);

/**
 * Presenter view: current and next slide, notes, timer and controls.
 * Arrow, Page and Space keys move between slides; Escape exits.
 */
export function SlidesPresenter({
  slides,
  index: rawIndex,
  onIndexChange,
  renderSlide,
  timer,
  labels,
  onExit,
  className,
}: SlidesPresenterProps) {
  const headingId = useId();
  const total = slides.length;
  const index = clampIndex(rawIndex, total);
  const go = (target: number) => onIndexChange(clampIndex(target, total));

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.target !== event.currentTarget && isInteractive(event.target))
      return;
    if (nextKeys.has(event.key)) go(index + 1);
    else if (previousKeys.has(event.key)) go(index - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(total - 1);
    else if (event.key === 'Escape' && onExit) onExit();
    else return;
    event.preventDefault();
  }

  const next = slides[index + 1];

  return (
    // The region takes focus so slide keys work before any control is used.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
    <section
      aria-labelledby={headingId}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className={cn('flex min-h-0 flex-col gap-4 outline-none', className)}
    >
      <h2 id={headingId} className="sr-only">
        {labels.current}
      </h2>
      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <SlidesSlidePreview
          slide={slides[index]}
          index={index}
          renderSlide={renderSlide}
          labels={{ label: labels.current, emptyTitle: labels.end }}
          surface="presenter-current"
        />
        <div className="flex min-h-0 min-w-0 flex-col gap-4">
          <SlidesPresenterTimer
            state={timer.state}
            elapsedMs={timer.elapsedMs}
            onStart={timer.start}
            onPause={timer.pause}
            onResume={timer.resume}
            onReset={timer.reset}
            labels={labels.timer}
          />
          <section aria-label={labels.next} className="flex flex-col gap-2">
            <p className="font-medium text-muted-foreground text-sm">
              {labels.next}
            </p>
            {next ? (
              <SlidesSlidePreview
                slide={next}
                index={index + 1}
                renderSlide={renderSlide}
                labels={{ label: labels.next, emptyTitle: labels.end }}
                surface="presenter-next"
              />
            ) : (
              <Empty compact dashed title={labels.end} />
            )}
          </section>
          <SlidesSpeakerNotes
            notes={slides[index]?.speakerNotes}
            labels={labels.notes}
            size="large"
            className="min-h-40 flex-1"
          />
        </div>
      </div>
      <SlidesPresenterControls
        index={index}
        total={total}
        onIndexChange={go}
        onExit={onExit}
        labels={labels.controls}
        className="self-center"
      />
    </section>
  );
}

function isInteractive(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement &&
    target.closest('button, input, textarea, select, a, [contenteditable]') !==
      null
  );
}
