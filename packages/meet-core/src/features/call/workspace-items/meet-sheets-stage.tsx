'use client';

import type { MeetEmbeddedWorkspaceItemContent } from '@tuturuuu/internal-api/meet-call';
import { useSheetsWorkbookLabels } from '@tuturuuu/ui/office/hooks/use-office-editor-labels';
import {
  createWorksheet,
  hasEditorSchema,
  OFFICE_EDITOR_KINDS,
  parseSheetContent,
  serializeSheetContent,
} from '@tuturuuu/ui/office/lib/office-content';
import { SheetsWorkbookEditor } from '@tuturuuu/ui/office/sheets/sheets-workbook-editor';
import { useSheetFormulas } from '@tuturuuu/ui/office/sheets/use-sheet-formulas';
import type { SheetsWorkbook } from '@tuturuuu/ui/office/sheets/workbook-model';
import type { SheetsSaveAdapter } from '@tuturuuu/ui/office/sheets/workbook-types';
import { OfficeUnsupportedContent } from '@tuturuuu/ui/office/workspace/office-editor-notices';
import { useMemo, useState } from 'react';
import { usePaneUnsaved } from '../stage-layout/activity-shell';
import { useOfficeStageSave } from './use-office-stage-save';
import { WorkspaceItemStageNotice } from './workspace-item-stage-notice';

type OfficeStageContent = Extract<
  MeetEmbeddedWorkspaceItemContent,
  { app: 'slides' | 'sheets' }
>;

/** The parsed workbook, or null for content this editor cannot represent. */
function initialWorkbook(
  content: OfficeStageContent,
  firstSheetName: string
): SheetsWorkbook | null {
  const { item } = content;
  const supported = hasEditorSchema(
    {
      content: item.content,
      content_schema: item.contentSchema,
      content_schema_version: item.contentSchemaVersion,
    },
    'sheet'
  );
  if (!supported) return null;
  return parseSheetContent(item.content, () => {
    const sheet = createWorksheet(crypto.randomUUID(), firstSheetName);
    return { sheets: [sheet], activeSheetId: sheet.id };
  });
}

/**
 * The shared Sheet, edited in the call with formulas evaluated locally.
 * Saves are revision-checked; a newer revision saved elsewhere is offered
 * as a reload, which says when it would discard unsaved edits.
 */
export function MeetSheetsStage({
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
  const labels = useSheetsWorkbookLabels();
  const [initial] = useState(() =>
    initialWorkbook(content, labels.newSheetName(1))
  );

  if (!initial) return <OfficeUnsupportedContent />;
  return (
    <SheetsStageEditor
      meetingId={meetingId}
      content={content}
      latest={latest}
      initial={initial}
      onReload={onReload}
    />
  );
}

function SheetsStageEditor({
  meetingId,
  content,
  latest,
  initial,
  onReload,
}: {
  meetingId: string;
  content: OfficeStageContent;
  latest: OfficeStageContent;
  initial: SheetsWorkbook;
  onReload: () => void;
}) {
  const labels = useSheetsWorkbookLabels();
  const [workbook, setWorkbook] = useState(initial);
  const [dirty, setDirty] = useState(false);
  usePaneUnsaved(dirty);
  const evaluate = useSheetFormulas(workbook.sheets);
  const { save, conflict, newer } = useOfficeStageSave({
    meetingId,
    content,
    latestRevision: latest.item.revision,
    schemaVersion: OFFICE_EDITOR_KINDS.sheet.schemaVersion,
  });
  const saveAdapter = useMemo<SheetsSaveAdapter | undefined>(
    () =>
      save && {
        save: async (snapshot, { signal }) => {
          await save(serializeSheetContent(snapshot), signal);
        },
      },
    [save]
  );

  const notice = conflict
    ? ({ kind: 'conflict' } as const)
    : newer
      ? ({ kind: 'newer', dirty } as const)
      : ({ kind: 'none' } as const);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <WorkspaceItemStageNotice notice={notice} onReload={onReload} />
      <SheetsWorkbookEditor
        value={workbook}
        onChange={setWorkbook}
        evaluate={evaluate}
        labels={labels}
        saveAdapter={saveAdapter}
        readOnly={!content.access.canEdit}
        onUnsavedChange={setDirty}
        className="min-h-0 flex-1"
      />
    </div>
  );
}
