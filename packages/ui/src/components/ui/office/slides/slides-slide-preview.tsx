import { Presentation } from '@tuturuuu/icons';
import { Empty } from '@tuturuuu/ui/empty';
import { cn } from '@tuturuuu/utils/format';
import { SlidesSlideFrame } from './slides-slide-frame';
import type {
  SlidesDeckSlide,
  SlidesPreviewLabels,
  SlidesRenderSurface,
  SlidesSlideRenderer,
} from './types';

export interface SlidesSlidePreviewProps {
  slide: SlidesDeckSlide | undefined;
  index: number;
  renderSlide: SlidesSlideRenderer;
  labels: SlidesPreviewLabels;
  surface?: Extract<
    SlidesRenderSurface,
    'preview' | 'presenter-current' | 'presenter-next'
  >;
  className?: string;
}

/** One slide drawn by the injected renderer, or an empty frame. */
export function SlidesSlidePreview({
  slide,
  index,
  renderSlide,
  labels,
  surface = 'preview',
  className,
}: SlidesSlidePreviewProps) {
  return (
    <section aria-label={labels.label} className={cn('min-w-0', className)}>
      <SlidesSlideFrame>
        {slide ? (
          renderSlide(slide, { index, surface })
        ) : (
          <Empty
            compact
            icon={Presentation}
            title={labels.emptyTitle}
            className="absolute inset-0"
          />
        )}
      </SlidesSlideFrame>
    </section>
  );
}
