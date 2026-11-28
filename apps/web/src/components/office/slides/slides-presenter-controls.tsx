'use client';

import { ChevronLeft, ChevronRight, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  FloatingBar,
  FloatingBarGroup,
  FloatingBarSeparator,
} from '@tuturuuu/ui/floating-bar';
import type { SlidesPresenterControlsLabels } from './types';

export interface SlidesPresenterControlsProps {
  index: number;
  total: number;
  onIndexChange: (index: number) => void;
  onExit?: () => void;
  labels: SlidesPresenterControlsLabels;
  className?: string;
}

/** Floating previous / position / next / exit bar for presenting. */
export function SlidesPresenterControls({
  index,
  total,
  onIndexChange,
  onExit,
  labels,
  className,
}: SlidesPresenterControlsProps) {
  const position = total > 0 ? labels.slidePosition(index + 1, total) : '';

  return (
    <FloatingBar role="toolbar" aria-label={labels.label} className={className}>
      <FloatingBarGroup>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={labels.previous}
          onClick={() => onIndexChange(index - 1)}
          disabled={index <= 0}
        >
          <ChevronLeft className="size-4" />
        </Button>
        <span
          aria-live="polite"
          className="min-w-16 px-2 text-center text-sm tabular-nums"
        >
          {position}
        </span>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={labels.next}
          onClick={() => onIndexChange(index + 1)}
          disabled={index >= total - 1}
        >
          <ChevronRight className="size-4" />
        </Button>
      </FloatingBarGroup>
      {onExit ? (
        <>
          <FloatingBarSeparator />
          <FloatingBarGroup>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={labels.exit}
              onClick={onExit}
            >
              <X className="size-4" />
            </Button>
          </FloatingBarGroup>
        </>
      ) : null}
    </FloatingBar>
  );
}
