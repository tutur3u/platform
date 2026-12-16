'use client';

import {
  type MeetEmbeddedWorkspaceItemContent,
  saveMeetWorkspaceItemContent,
} from '@tuturuuu/internal-api/meet-call';
import type { OfficeContent } from '@tuturuuu/internal-api/office';
import { OfficeRevisionConflictError } from '@tuturuuu/ui/office/lib/office-content';
import { useCallback, useRef, useState } from 'react';

type OfficeStageContent = Extract<
  MeetEmbeddedWorkspaceItemContent,
  { app: 'sheets' | 'slides' }
>;

/**
 * Revision-checked saving for an embedded Slide deck or Sheet. Every save
 * names the revision this editor last loaded or saved; a 409 stops further
 * saves so a stale copy never overwrites a teammate's work, and the editor
 * keeps its unsaved draft. `newer` reports a revision the background read
 * saw that this editor has not loaded.
 */
export function useOfficeStageSave({
  meetingId,
  content,
  latestRevision,
  schemaVersion,
}: {
  meetingId: string;
  /** The content the editor was mounted with. */
  content: OfficeStageContent;
  /** The revision of the latest background read. */
  latestRevision: number;
  schemaVersion: number;
}) {
  const base = useRef(content.item.revision);
  const [revision, setRevision] = useState(content.item.revision);
  const [conflict, setConflict] = useState(false);
  const halted = useRef(false);
  const canEdit = content.access.canEdit;
  const { app, instanceId } = content;

  const save = useCallback(
    async (next: OfficeContent, signal?: AbortSignal) => {
      if (halted.current) throw new OfficeRevisionConflictError(base.current);
      const result = await saveMeetWorkspaceItemContent(
        meetingId,
        {
          app,
          instanceId,
          content: next,
          contentSchemaVersion: schemaVersion,
          baseRevision: base.current,
        },
        undefined,
        signal
      );
      switch (result.status) {
        case 'saved': {
          base.current = result.revision ?? base.current + 1;
          setRevision(base.current);
          return;
        }
        case 'conflict': {
          halted.current = true;
          setConflict(true);
          throw new OfficeRevisionConflictError(
            result.currentRevision ?? base.current
          );
        }
      }
    },
    [meetingId, app, instanceId, schemaVersion]
  );

  return {
    save: canEdit ? save : undefined,
    conflict,
    newer: !conflict && latestRevision > revision,
  };
}
