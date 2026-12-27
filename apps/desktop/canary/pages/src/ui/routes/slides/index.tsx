import { Play, Presentation } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ColumnProps } from '../../app/pages';
import { useI18n } from '../../i18n';
import type { ItemApp } from '../../office/calls';
import { asKept, openSlides, writeSlides } from '../../office/forms';
import { ItemColumn } from '../../office/item-column';
import { type EditorProps, ItemPage } from '../../office/item-page';
import { parseMarkdownDeck } from '../../office/slides/markdown';
import { clampIndex, SlidesEditor } from '../../office/slides/slides-editor';
import { renderSlidesMarkdown } from '../../office/slides/slides-markdown-renderer';
import { SlidesPresenter } from '../../office/slides/slides-presenter';
import { useSlidesPresenterTimer } from '../../office/slides/use-slides-presenter-timer';
import { ItemSide } from '../sheets/item-side';

const SLIDES: ItemApp<string> & { app: 'slides' } = {
  app: 'slides',
  kind: 'slides',
  list: 'presentations',
  longestTitle: 200,
  open: openSlides,
  write: writeSlides,
  same: (a, b) => a === b,
  mark: asKept,
  isBlank: (markdown) => !markdown.trim(),
};
const blank = () => '';

export const SlidesColumn = (props: ColumnProps) => (
  <ItemColumn of={SLIDES} icon={Presentation} {...props} />
);
export const SlidesView = () => (
  <ItemSide of={SLIDES}>
    <ItemPage of={SLIDES} icon={Presentation} editor={Editor} blank={blank} />
  </ItemSide>
);

function Editor({ initial, onDraft }: EditorProps<string>) {
  const { t } = useI18n();
  const [source, setSource] = useState(initial);
  const [selected, setSelected] = useState(0);
  const [isPresenting, setPresenting] = useState(false);
  const timer = useSlidesPresenterTimer();
  const slides = useMemo(() => parseMarkdownDeck(source), [source]);
  const index = clampIndex(selected, slides.length);
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // So the arrow keys work at once.
    if (isPresenting)
      stage.current
        ?.querySelector<HTMLElement>('section[tabindex="-1"]')
        ?.focus();
  }, [isPresenting]);
  const labels = useMemo(() => {
    const slidePosition = (position: number, total: number) =>
      t('slides.position', { position, total });
    const notes = { label: t('slides.notes'), empty: t('slides.noNotes') };
    return {
      editor: {
        source: {
          label: t('slides.source'),
          placeholder: t('slides.sourceHint'),
        },
        slides: {
          label: t('slides.slides'),
          emptyTitle: t('slides.noSlides'),
          emptyDescription: t('slides.noSlidesHint'),
          slidePosition,
        },
        preview: {
          label: t('slides.preview'),
          emptyTitle: t('slides.noPreview'),
        },
        notes,
      },
      presenter: {
        current: t('slides.current'),
        next: t('slides.next'),
        end: t('slides.end'),
        notes,
        timer: {
          label: t('slides.timer'),
          start: t('slides.start'),
          pause: t('slides.pause'),
          resume: t('slides.resume'),
          reset: t('slides.reset'),
        },
        controls: {
          label: t('slides.controls'),
          previous: t('slides.back'),
          next: t('slides.next'),
          exit: t('slides.exit'),
          slidePosition,
        },
      },
    };
  }, [t]);
  if (isPresenting)
    return (
      <div
        ref={stage}
        className="fixed inset-0 z-50 flex bg-background p-4 md:p-6"
      >
        <SlidesPresenter
          slides={slides}
          index={index}
          onIndexChange={setSelected}
          renderSlide={renderSlidesMarkdown}
          timer={timer}
          labels={labels.presenter}
          onExit={() => setPresenting(false)}
          className="min-h-0 flex-1"
        />
      </div>
    );
  return (
    <SlidesEditor
      source={source}
      onSourceChange={(next) => {
        setSource(next);
        onDraft(next);
      }}
      slides={slides}
      selectedIndex={index}
      onSelectedIndexChange={setSelected}
      renderSlide={renderSlidesMarkdown}
      labels={labels.editor}
      className="h-full overflow-y-auto p-4"
      toolbar={
        <Button
          size="sm"
          disabled={!slides.length}
          onClick={() => setPresenting(true)}
        >
          <Play aria-hidden="true" />
          {t('slides.present')}
        </Button>
      }
    />
  );
}
