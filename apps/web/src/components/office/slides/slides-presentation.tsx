'use client';

import { Maximize2, Minimize2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useCallback, useRef, useState } from 'react';
import { SlidesPresenter } from './slides-presenter';
import type { SlidesPresentationLabels } from './slides-workspace-types';
import type { SlidesDeckSlide, SlidesSlideRenderer } from './types';
import { useSlidesFullscreen } from './use-slides-fullscreen';
import type { SlidesPresenterTimerController } from './use-slides-presenter-timer';

export interface SlidesPresentationProps {
  slides: readonly SlidesDeckSlide[];
  index: number;
  onIndexChange: (index: number) => void;
  renderSlide: SlidesSlideRenderer;
  timer: SlidesPresenterTimerController;
  labels: SlidesPresentationLabels;
  onExit: () => void;
  className?: string;
}

/**
 * Presenter view with a fullscreen toggle. Fullscreen covers this element
 * only; leaving the presentation also leaves fullscreen.
 */
export function SlidesPresentation({
  slides,
  index,
  onIndexChange,
  renderSlide,
  timer,
  labels,
  onExit,
  className,
}: SlidesPresentationProps) {
  const root = useRef<HTMLDivElement | null>(null);
  // Focus the presenter once on entry so slide keys work immediately.
  const attachRoot = useCallback((node: HTMLDivElement | null) => {
    root.current = node;
    node?.querySelector<HTMLElement>('section[tabindex="0"]')?.focus();
  }, []);
  const fullscreen = useSlidesFullscreen(root);
  const [refused, setRefused] = useState(false);

  async function toggleFullscreen() {
    setRefused(!(await fullscreen.toggle()));
  }

  async function exit() {
    if (fullscreen.active) await fullscreen.toggle();
    onExit();
  }

  return (
    <div
      ref={attachRoot}
      className={cn(
        'flex min-h-0 flex-col gap-3 bg-background',
        fullscreen.active && 'p-4 sm:p-6',
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-end gap-2">
        {refused ? (
          <p role="status" className="me-auto text-muted-foreground text-sm">
            {labels.fullscreenUnavailable}
          </p>
        ) : null}
        {fullscreen.supported ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={fullscreen.active}
            onClick={() => void toggleFullscreen()}
          >
            {fullscreen.active ? (
              <Minimize2 aria-hidden />
            ) : (
              <Maximize2 aria-hidden />
            )}
            {fullscreen.active ? labels.exitFullscreen : labels.fullscreen}
          </Button>
        ) : null}
      </div>
      <SlidesPresenter
        slides={slides}
        index={index}
        onIndexChange={onIndexChange}
        renderSlide={renderSlide}
        timer={timer}
        labels={labels.presenter}
        onExit={() => void exit()}
        className="min-h-0 flex-1"
      />
    </div>
  );
}
