import type { ReactNode } from 'react';

/**
 * One slide of a Markdown deck. Structurally matches `MarkdownSlide` from
 * `@tuturuuu/office-slides-core/markdown`, so parsed decks pass straight in
 * without this module depending on the parser.
 */
export interface SlidesDeckSlide {
  markdown: string;
  speakerNotes: string;
}

/** Where a slide is being drawn, so a renderer can scale or simplify. */
export type SlidesRenderSurface =
  | 'thumbnail'
  | 'preview'
  | 'presenter-current'
  | 'presenter-next';

export interface SlidesRenderContext {
  index: number;
  surface: SlidesRenderSurface;
}

/**
 * Draws one slide. Injected by the caller so Markdown rendering, sanitising
 * and theming stay outside these components.
 */
export type SlidesSlideRenderer = (
  slide: SlidesDeckSlide,
  context: SlidesRenderContext
) => ReactNode;

/** Formats a 1-based position, for example "Slide 2 of 8". */
export type SlidesPositionFormatter = (
  position: number,
  total: number
) => string;

export interface SlidesSourceEditorLabels {
  label: string;
  placeholder: string;
}

export interface SlidesSlideListLabels {
  label: string;
  emptyTitle: string;
  emptyDescription: string;
  slidePosition: SlidesPositionFormatter;
}

export interface SlidesPreviewLabels {
  label: string;
  emptyTitle: string;
}

export interface SlidesSpeakerNotesLabels {
  label: string;
  empty: string;
}

export interface SlidesPresenterTimerLabels {
  label: string;
  start: string;
  pause: string;
  resume: string;
  reset: string;
}

export interface SlidesPresenterControlsLabels {
  label: string;
  previous: string;
  next: string;
  exit: string;
  slidePosition: SlidesPositionFormatter;
}

export interface SlidesPresenterLabels {
  current: string;
  next: string;
  end: string;
  notes: SlidesSpeakerNotesLabels;
  timer: SlidesPresenterTimerLabels;
  controls: SlidesPresenterControlsLabels;
}

export interface SlidesEditorLabels {
  source: SlidesSourceEditorLabels;
  slides: SlidesSlideListLabels;
  preview: SlidesPreviewLabels;
  notes: SlidesSpeakerNotesLabels;
}
