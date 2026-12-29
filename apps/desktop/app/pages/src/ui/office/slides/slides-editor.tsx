import { cn } from '@tuturuuu/utils/format';
import type { ReactNode } from 'react';
import { SlidesSlideList } from './slides-slide-list';
import { SlidesSlidePreview } from './slides-slide-preview';
import { SlidesSourceEditor } from './slides-source-editor';
import { SlidesSpeakerNotes } from './slides-speaker-notes';
import type {
  SlidesDeckSlide,
  SlidesEditorLabels,
  SlidesSlideRenderer,
} from './types';

export interface SlidesEditorProps {
  /** Whole-deck Markdown source. */
  source: string;
  onSourceChange: (source: string) => void;
  /** Slides parsed from `source` by the caller, e.g. with `parseMarkdownDeck`. */
  slides: readonly SlidesDeckSlide[];
  selectedIndex: number;
  onSelectedIndexChange: (index: number) => void;
  renderSlide: SlidesSlideRenderer;
  labels: SlidesEditorLabels;
  readOnly?: boolean;
  /** Optional toolbar slot, for example a Present action. */
  toolbar?: ReactNode;
  className?: string;
}

/**
 * Controlled deck editor: slide list, Markdown source, preview and notes.
 * A narrow page stacks the regions with a horizontal slide strip and scrolls:
 * none of them may shrink there, or the preview lies over the source. A wide one
 * shows the list, source and preview side by side.
 */
export function SlidesEditor({
  source,
  onSourceChange,
  slides,
  selectedIndex,
  onSelectedIndexChange,
  renderSlide,
  labels,
  readOnly,
  toolbar,
  className,
}: SlidesEditorProps) {
  const index = clampIndex(selectedIndex, slides.length);
  const slide = slides[index];

  return (
    <div className={cn('flex min-h-0 flex-col gap-4', className)}>
      {toolbar ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {toolbar}
        </div>
      ) : null}
      <div className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[12rem_minmax(0,1fr)_minmax(0,1fr)]">
        <SlidesSlideList
          slides={slides}
          selectedIndex={index}
          onSelectedIndexChange={onSelectedIndexChange}
          renderSlide={renderSlide}
          labels={labels.slides}
          orientation="horizontal"
          className="lg:hidden"
        />
        <SlidesSlideList
          slides={slides}
          selectedIndex={index}
          onSelectedIndexChange={onSelectedIndexChange}
          renderSlide={renderSlide}
          labels={labels.slides}
          className="hidden lg:block lg:overflow-y-auto"
        />
        <SlidesSourceEditor
          value={source}
          onValueChange={onSourceChange}
          labels={labels.source}
          readOnly={readOnly}
          className="order-last lg:order-none"
        />
        <div className="flex min-h-0 min-w-0 flex-col gap-4">
          <SlidesSlidePreview
            slide={slide}
            index={index}
            renderSlide={renderSlide}
            labels={labels.preview}
          />
          <SlidesSpeakerNotes
            notes={slide?.speakerNotes}
            labels={labels.notes}
            className="min-h-32 flex-1"
          />
        </div>
      </div>
    </div>
  );
}

/** Keeps a selection valid while slides are added or removed in the source. */
export function clampIndex(index: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(Math.max(index, 0), total - 1);
}
