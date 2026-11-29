'use client';

import { useMemo } from 'react';
import { SlidesWorkspace } from '@/components/office/slides/slides-workspace';
import type { SlidesSaveAdapter } from '@/components/office/slides/use-slides-save';
import {
  OFFICE_EDITOR_KINDS,
  serializeSlidesContent,
} from '../_lib/office-content';
import { OfficeConflictNotice } from './office-editor-notices';
import { useSlidesWorkspaceLabels } from './use-office-editor-labels';
import { useOfficeRevisionSave } from './use-office-revision-save';

export interface SlidesItemEditorProps {
  readonly wsId: string;
  readonly itemId: string;
  readonly revision: number;
  readonly initialSource: string;
  readonly readOnly: boolean;
  readonly latestHref: string;
}

export function SlidesItemEditor({
  wsId,
  itemId,
  revision,
  initialSource,
  readOnly,
  latestHref,
}: SlidesItemEditorProps) {
  const labels = useSlidesWorkspaceLabels();
  const { save, conflict } = useOfficeRevisionSave({
    wsId,
    itemId,
    revision,
    schemaVersion: OFFICE_EDITOR_KINDS.slides.schemaVersion,
    readOnly,
  });
  const saveAdapter = useMemo<SlidesSaveAdapter | undefined>(
    () =>
      save && {
        save: (markdown) => save(serializeSlidesContent(markdown)),
      },
    [save]
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {conflict ? <OfficeConflictNotice latestHref={latestHref} /> : null}
      <SlidesWorkspace
        initialSource={initialSource}
        saveAdapter={saveAdapter}
        labels={labels}
        readOnly={readOnly}
        className="min-h-0 flex-1"
      />
    </div>
  );
}
