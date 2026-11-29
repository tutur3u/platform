import { cn } from '@tuturuuu/utils/format';
import { SlidesSlideFrame } from './slides-slide-frame';
import type { SlidesPrintDeckLabels } from './slides-workspace-types';
import type { SlidesDeckSlide, SlidesSlideRenderer } from './types';

export interface SlidesPrintDeckProps {
  slides: readonly SlidesDeckSlide[];
  renderSlide: SlidesSlideRenderer;
  labels: SlidesPrintDeckLabels;
  className?: string;
}

// 16:9 page matching the slide frame, so Print to PDF gives one slide a page.
const pageRule = '@page { size: 13.333in 7.5in; margin: 0; }';

/**
 * Print-only deck: hidden on screen, one full-bleed slide per page when
 * printed. Callers hide the surrounding screen UI with `print:hidden`.
 */
export function SlidesPrintDeck({
  slides,
  renderSlide,
  labels,
  className,
}: SlidesPrintDeckProps) {
  if (slides.length === 0) return null;

  return (
    <div className={cn('hidden print:block', className)}>
      <style>{pageRule}</style>
      {slides.map((slide, index) => (
        // Slides have no stable id; position is their identity in a deck.
        <section
          key={index}
          aria-label={labels.slidePosition(index + 1, slides.length)}
          className="break-inside-avoid break-after-page last:break-after-auto"
        >
          {/* oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor */}
          <SlidesSlideFrame className="rounded-none ring-0 [print-color-adjust:exact]">
            {renderSlide(slide, { index, surface: 'preview' })}
          </SlidesSlideFrame>
        </section>
      ))}
    </div>
  );
}
