'use client';

import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import type { SheetsWorkbookLabels } from '@/components/office/sheets/workbook-types';
import type { SlidesWorkspaceLabels } from '@/components/office/slides/slides-workspace-types';

export function useSlidesWorkspaceLabels(): SlidesWorkspaceLabels {
  const t = useTranslations('office-workspace.slides_editor');
  return useMemo(() => {
    const slidePosition = (position: number, total: number) =>
      t('slide_position', { position, total });
    const notes = { label: t('notes.label'), empty: t('notes.empty') };
    return {
      editor: {
        source: {
          label: t('source.label'),
          placeholder: t('source.placeholder'),
        },
        slides: {
          label: t('slides.label'),
          emptyTitle: t('slides.empty_title'),
          emptyDescription: t('slides.empty_description'),
          slidePosition,
        },
        preview: {
          label: t('preview.label'),
          emptyTitle: t('preview.empty_title'),
        },
        notes,
      },
      toolbar: {
        label: t('toolbar.label'),
        save: t('toolbar.save'),
        present: t('toolbar.present'),
        print: t('toolbar.print'),
        status: {
          dirty: t('status.dirty'),
          saving: t('status.saving'),
          saved: t('status.saved'),
          error: t('status.error'),
        },
      },
      presentation: {
        presenter: {
          current: t('presenter.current'),
          next: t('presenter.next'),
          end: t('presenter.end'),
          notes,
          timer: {
            label: t('presenter.timer.label'),
            start: t('presenter.timer.start'),
            pause: t('presenter.timer.pause'),
            resume: t('presenter.timer.resume'),
            reset: t('presenter.timer.reset'),
          },
          controls: {
            label: t('presenter.controls.label'),
            previous: t('presenter.controls.previous'),
            next: t('presenter.controls.next'),
            exit: t('presenter.controls.exit'),
            slidePosition,
          },
        },
        fullscreen: t('presentation.fullscreen'),
        exitFullscreen: t('presentation.exit_fullscreen'),
        fullscreenUnavailable: t('presentation.fullscreen_unavailable'),
      },
      print: { slidePosition },
    };
  }, [t]);
}

export function useSheetsWorkbookLabels(): SheetsWorkbookLabels {
  const t = useTranslations('office-workspace.sheets_editor');
  return useMemo(
    () => ({
      grid: { selectAll: t('grid.select_all') },
      formulaBar: {
        nameBox: t('formula_bar.name_box'),
        nameBoxPlaceholder: t('formula_bar.name_box_placeholder'),
        invalidReference: t('formula_bar.invalid_reference'),
        formula: t('formula_bar.formula'),
        formulaPlaceholder: t('formula_bar.formula_placeholder'),
      },
      tabs: {
        tabList: t('tabs.tab_list'),
        addSheet: t('tabs.add_sheet'),
      },
      cellEditor: t('cell_editor'),
      save: {
        save: t('save.save'),
        saving: t('save.saving'),
        saved: t('save.saved'),
        failed: t('save.failed'),
      },
      newSheetName: (position: number) => t('new_sheet_name', { position }),
    }),
    [t]
  );
}
