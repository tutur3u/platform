'use client';

import {
  type MeetEmbeddedWorkspaceItemContent,
  saveMeetWorkspaceItemContent,
} from '@tuturuuu/internal-api/meet-call';
import type { OfficeContent } from '@tuturuuu/internal-api/office';
import { OfficeRevisionConflictError } from '@tuturuuu/ui/office/lib/office-content';
import { useCallback, useMemo, useRef, useState } from 'react';
import { createOwnSaves } from './own-save';

type OfficeStageContent = Extract<
  MeetEmbeddedWorkspaceItemContent,
  { app: 'sheets' | 'slides' }
>;

/**
 * Revision-checked saving for an embedded Slide deck or Sheet. Every save
 * names the revision this editor last loaded or saved; a 409 stops further
 * saves so a stale copy never overwrites a teammate's work, and the editor
 * keeps its unsaved draft. This editor's own save, stored although its answer
 * was lost, is not a conflict. `newer` reports a revision the background read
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

  const ownSaves = useMemo(
    () => createOwnSaves(meetingId, instanceId),
    [meetingId, instanceId]
  );
  const save = useCallback(
    async (next: OfficeContent, signal?: AbortSignal) => {
      if (halted.current) throw new OfficeRevisionConflictError(base.current);
      const result = await ownSaves.send(
        next,
        () =>
          saveMeetWorkspaceItemContent(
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
          ),
        (stored) => {
          if ('revision' in stored) base.current = stored.revision;
        },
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
    [meetingId, app, instanceId, schemaVersion, ownSaves]
  );

  return {
    save: canEdit ? save : undefined,
    conflict,
    newer: !conflict && latestRevision > revision,
  };
}
