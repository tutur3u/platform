'use client';

import type { MarkdownSlide } from '@tuturuuu/office-slides-core/markdown';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { clampIndex } from '@/components/office/slides/slides-editor';
import { renderSlidesMarkdown } from '@/components/office/slides/slides-markdown-renderer';
import { SlidesPresentation } from '@/components/office/slides/slides-presentation';
import { useSlidesPresenterTimer } from '@/components/office/slides/use-slides-presenter-timer';
import { useSlidesWorkspaceLabels } from './use-office-editor-labels';

export interface SlidesItemPresenterProps {
  readonly slides: readonly MarkdownSlide[];
  /** Zero-based slide to open on, already clamped by the caller. */
  readonly initialIndex: number;
  readonly editorHref: string;
}

/**
 * Presenter view for a saved deck: full current slide, next slide, speaker
 * notes, timer and controls. The open slide is kept in `?slide=` so a reload
 * returns to it; exiting returns to the editor.
 */
export function SlidesItemPresenter({
  slides,
  initialIndex,
  editorHref,
}: SlidesItemPresenterProps) {
  const router = useRouter();
  const labels = useSlidesWorkspaceLabels();
  const timer = useSlidesPresenterTimer();
  const [index, setIndex] = useState(() =>
    clampIndex(initialIndex, slides.length)
  );

  function changeIndex(next: number) {
    const target = clampIndex(next, slides.length);
    setIndex(target);
    const url = new URL(window.location.href);
    url.searchParams.set('slide', String(target + 1));
    window.history.replaceState(null, '', url);
  }

  return (
    <SlidesPresentation
      slides={slides}
      index={index}
      onIndexChange={changeIndex}
      renderSlide={renderSlidesMarkdown}
      timer={timer}
      labels={labels.presentation}
      onExit={() => router.push(editorHref)}
      className="min-h-0 flex-1"
    />
  );
}
