'use client';

import type { MeetEmbeddedWorkspaceItemContent } from '@tuturuuu/internal-api/meet-call';
import { useSlidesWorkspaceLabels } from '@tuturuuu/ui/office/hooks/use-office-editor-labels';
import {
  hasEditorSchema,
  OFFICE_EDITOR_KINDS,
  parseSlidesContent,
  serializeSlidesContent,
} from '@tuturuuu/ui/office/lib/office-content';
import { SlidesWorkspace } from '@tuturuuu/ui/office/slides/slides-workspace';
import { OfficeUnsupportedContent } from '@tuturuuu/ui/office/workspace/office-editor-notices';
import { useMemo, useState } from 'react';
import { useOfficeStageSave } from './use-office-stage-save';
import { WorkspaceItemStageNotice } from './workspace-item-stage-notice';

type OfficeStageContent = Extract<
  MeetEmbeddedWorkspaceItemContent,
  { app: 'slides' | 'sheets' }
>;

/**
 * The shared Slide deck, edited in the call. Saves are revision-checked;
 * a newer revision saved elsewhere is offered as a reload, which says when
 * it would discard unsaved edits. Content from a newer editor is not opened.
 */
export function MeetSlidesStage({
  meetingId,
  content,
  latest,
  onReload,
}: {
  meetingId: string;
  /** The content this editor was mounted with. */
  content: OfficeStageContent;
  /** The latest background read, for noticing newer revisions. */
  latest: OfficeStageContent;
  /** Reads the latest content and remounts the editor with it. */
  onReload: () => void;
}) {
  const labels = useSlidesWorkspaceLabels();
  const [dirty, setDirty] = useState(false);
  const source = useMemo(() => {
    const item = content.item;
    const supported = hasEditorSchema(
      {
        content: item.content,
        content_schema: item.contentSchema,
        content_schema_version: item.contentSchemaVersion,
      },
      'slides'
    );
    return supported ? parseSlidesContent(item.content) : null;
  }, [content.item]);
  const { save, conflict, newer } = useOfficeStageSave({
    meetingId,
    content,
    latestRevision: latest.item.revision,
    schemaVersion: OFFICE_EDITOR_KINDS.slides.schemaVersion,
  });
  const saveAdapter = useMemo(
    () =>
      save && {
        save: async (markdown: string) => {
          await save(serializeSlidesContent(markdown));
          setDirty(false);
        },
      },
    [save]
  );

  if (source === null) return <OfficeUnsupportedContent />;

  const notice = conflict
    ? ({ kind: 'conflict' } as const)
    : newer
      ? ({ kind: 'newer', dirty } as const)
      : ({ kind: 'none' } as const);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3"
      // Any edit inside the deck counts as unsaved until the next save.
      onInput={() => setDirty(true)}
    >
      <WorkspaceItemStageNotice notice={notice} onReload={onReload} />
      <SlidesWorkspace
        initialSource={source}
        saveAdapter={saveAdapter}
        labels={labels}
        readOnly={!content.access.canEdit}
        className="min-h-0 flex-1"
      />
    </div>
  );
}
