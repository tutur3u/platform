'use client';

import { parseMarkdownDeck } from '@tuturuuu/office-slides-core/markdown';
import { cn } from '@tuturuuu/utils/format';
import { type KeyboardEvent, useMemo, useState } from 'react';
import { useUnsavedChange } from '../hooks/use-unsaved-change';
import { clampIndex, SlidesEditor } from './slides-editor';
import { renderSlidesMarkdown } from './slides-markdown-renderer';
import { SlidesPresentation } from './slides-presentation';
import { SlidesPrintDeck } from './slides-print-deck';
import { SlidesWorkspaceToolbar } from './slides-workspace-toolbar';
import type { SlidesWorkspaceLabels } from './slides-workspace-types';
import type { SlidesSlideRenderer } from './types';
import { useSlidesPresenterTimer } from './use-slides-presenter-timer';
import { type SlidesSaveAdapter, useSlidesSave } from './use-slides-save';

export interface SlidesWorkspaceProps {
  /** Markdown source loaded by the caller; treated as the saved snapshot. */
  initialSource: string;
  /** Storage for the source. Without it the deck edits locally and the Save action is hidden. */
  saveAdapter?: SlidesSaveAdapter;
  /** Overrides the default sanitised Markdown renderer. */
  renderSlide?: SlidesSlideRenderer;
  labels: SlidesWorkspaceLabels;
  readOnly?: boolean;
  /** Called with whether the deck holds edits that are not saved. */
  onUnsavedChange?: (unsaved: boolean) => void;
  className?: string;
}

type WorkspaceMode = 'edit' | 'present';

/**
 * Markdown deck editor with save status, presenter mode and Print to PDF.
 * Ctrl or Cmd+S saves while focus is inside the workspace.
 */
export function SlidesWorkspace({
  initialSource,
  saveAdapter,
  renderSlide = renderSlidesMarkdown,
  labels,
  readOnly,
  onUnsavedChange,
  className,
}: SlidesWorkspaceProps) {
  const [source, setSource] = useState(initialSource);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [mode, setMode] = useState<WorkspaceMode>('edit');
  const slides = useMemo(() => parseMarkdownDeck(source), [source]);
  const timer = useSlidesPresenterTimer();
  const { status, unsaved, save } = useSlidesSave(
    source,
    initialSource,
    readOnly ? undefined : saveAdapter
  );
  useUnsavedChange(unsaved, onUnsavedChange);
  const index = clampIndex(selectedIndex, slides.length);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's')
      return;
    event.preventDefault();
    if (status.kind === 'dirty' || status.kind === 'error') void save(source);
  }

  return (
    // Captures the save shortcut from any field inside the workspace.
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      onKeyDown={handleKeyDown}
      className={cn('flex min-h-0 flex-col', className)}
    >
      {mode === 'present' ? (
        <SlidesPresentation
          slides={slides}
          index={index}
          onIndexChange={setSelectedIndex}
          renderSlide={renderSlide}
          timer={timer}
          labels={labels.presentation}
          onExit={() => setMode('edit')}
          className="min-h-0 flex-1 print:hidden"
        />
      ) : (
        <SlidesEditor
          source={source}
          onSourceChange={setSource}
          slides={slides}
          selectedIndex={index}
          onSelectedIndexChange={setSelectedIndex}
          renderSlide={renderSlide}
          labels={labels.editor}
          readOnly={readOnly}
          className="min-h-0 flex-1 print:hidden"
          toolbar={
            <SlidesWorkspaceToolbar
              saveStatus={status}
              onSave={() => void save(source)}
              onPresent={() => setMode('present')}
              onPrint={() => window.print()}
              hasSlides={slides.length > 0}
              labels={labels.toolbar}
              className="w-full"
            />
          }
        />
      )}
      <SlidesPrintDeck
        slides={slides}
        renderSlide={renderSlide}
        labels={labels.print}
      />
    </div>
  );
}
