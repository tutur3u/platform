'use client';

import type { MeetEmbeddedWorkspaceItemContent } from '@tuturuuu/internal-api/meet-call';
import { CloudCheck, Loader2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { RichTextEditor } from '@tuturuuu/ui/text-editor/editor';
import {
  ToolbarLabelsProvider,
  toolbarLabelsFrom,
} from '@tuturuuu/ui/text-editor/toolbar-labels';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, useMemo, useRef } from 'react';
import {
  PaneHeaderExtras,
  usePaneUnsaved,
} from '../stage-layout/activity-shell';
import { useActivityPane } from '../stage-layout/activity-pane-context';
import { useMeetTool } from '../tools/context';
import {
  type MeetDocContent,
  type MeetDocSaveState,
  useMeetDocAutosave,
} from './use-meet-doc-autosave';
import { useMeetDocsRoom } from './use-meet-docs-room';
import {
  WorkspaceItemStageNotice,
  type WorkspaceItemStageNoticeState,
} from './workspace-item-stage-notice';

type DocContent = Extract<MeetEmbeddedWorkspaceItemContent, { app: 'docs' }>;

/** Stored bodies are serialized editor JSON; plain text becomes a paragraph. */
function parseDocContent(raw: string | null): MeetDocContent {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as MeetDocContent;
  } catch {
    // Not JSON: shown as text below.
  }
  return {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: raw }] }],
  };
}

function isNewer(latest: string | null, known: string | null) {
  if (!latest || !known) return false;
  return Date.parse(latest) > Date.parse(known);
}

/**
 * The shared Doc, edited in the call. In a live room every editor shares
 * one document; otherwise edits autosave against the loaded version, Ctrl
 * or Cmd+S saves at once, and a conflict stops saving until the latest
 * version is loaded.
 */
export function MeetDocStage({
  content,
  latest,
  meetingId,
  onReload,
}: {
  meetingId: string;
  /** The content this editor was mounted with. */
  content: DocContent;
  /** The latest background read, for noticing newer versions. */
  latest: DocContent;
  onReload: () => void;
}) {
  const t = useTranslations('meet.collaboration');
  const tStage = useTranslations('meet.call.workspace_items.stage');
  const { people, selfUserId } = useMeetTool();
  const toolbarLabels = useMemo(
    () => toolbarLabelsFrom((key) => t(`toolbar.${key}`)),
    [t]
  );
  const initial = useMemo(
    () => parseDocContent(content.document.content),
    [content.document.content]
  );
  const flushPendingRef = useRef<(() => MeetDocContent) | undefined>(undefined);
  const realtime = content.realtime;
  const canEdit = content.access.canEdit;
  const room = useMeetDocsRoom(realtime, content.wsId, content.itemId);
  const autosave = useMeetDocAutosave({
    meetingId,
    instanceId: content.instanceId,
    baseUpdatedAt: content.document.updatedAt,
    enabled: !realtime && canEdit,
  });
  // A draft still waiting is sent on the way out, and a live room takes edits as
  // they are made. A refused draft, one that failed to save, or edits made while
  // the live room is out of reach may be lost.
  const roomLost =
    canEdit &&
    room?.unsent === true &&
    (room.status === 'offline' || room.status === 'unavailable');
  usePaneUnsaved(
    roomLost ||
      autosave.state.kind === 'conflict' ||
      autosave.state.kind === 'error'
  );
  const roomUser = room?.user;
  const collaborationUser = useMemo(
    () =>
      roomUser && {
        ...roomUser,
        name:
          (selfUserId && people?.[selfUserId]?.displayName) ||
          tStage('collaborator'),
      },
    [roomUser, people, selfUserId, tStage]
  );

  const live = realtime && room?.loaded === true;
  const readOnly =
    !canEdit ||
    (realtime && (!room?.loaded || room.status === 'unavailable')) ||
    autosave.state.kind === 'conflict';

  const notice: WorkspaceItemStageNoticeState = realtime
    ? room?.status === 'unavailable'
      ? { kind: 'unavailable' }
      : room?.status === 'offline'
        ? { kind: 'offline' }
        : !room?.loaded
          ? { kind: 'connecting' }
          : { kind: 'none' }
    : autosave.state.kind === 'conflict'
      ? { kind: 'conflict' }
      : isNewer(latest.document.updatedAt, autosave.savedAt)
        ? {
            kind: 'newer',
            dirty:
              autosave.state.kind === 'pending' ||
              autosave.state.kind === 'error',
          }
        : { kind: 'none' };

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (realtime || !(event.metaKey || event.ctrlKey)) return;
    if (event.key.toLowerCase() !== 's') return;
    event.preventDefault();
    const current = flushPendingRef.current?.();
    if (current !== undefined) autosave.change(current);
    void autosave.flush();
  }

  return (
    // Captures the save shortcut from anywhere inside the editor.
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      onKeyDown={handleKeyDown}
      className="flex min-h-0 flex-1 flex-col"
      data-activity-flush=""
    >
      <div className="flex shrink-0 flex-col gap-2 px-4 pt-3 empty:hidden">
        <WorkspaceItemStageNotice notice={notice} onReload={onReload} />
        {!realtime && canEdit && (
          <DocSaveStatus
            state={autosave.state}
            onRetry={() => void autosave.flush()}
          />
        )}
      </div>
      {/* Edge to edge: the pane is the frame, and the toolbar spans it. */}
      <div className="@container flex min-h-0 flex-1 flex-col overflow-auto bg-background">
        <div className="flex w-full flex-1 flex-col">
          <ToolbarLabelsProvider labels={toolbarLabels} slashCommands>
            <RichTextEditor
              content={initial}
              onChange={realtime ? undefined : autosave.change}
              readOnly={readOnly}
              allowCollaboration={live}
              yjsDoc={live ? room?.provider.doc : undefined}
              yjsProvider={live ? room?.provider : undefined}
              collaborationUser={collaborationUser}
              writePlaceholder={tStage('doc_placeholder')}
              workspaceId={content.wsId}
              flushPendingRef={realtime ? undefined : flushPendingRef}
              fillHeight
              // oxlint-disable-next-line shadcn/no-restyle -- the pane is the frame
              className="mx-auto w-full max-w-4xl rounded-none border-0 px-5 pt-4 pb-16 focus-visible:outline-0 focus-visible:ring-0 @lg:px-8"
            />
          </ToolbarLabelsProvider>
        </div>
      </div>
    </div>
  );
}

function DocSaveStatus({
  state,
  onRetry,
}: {
  state: MeetDocSaveState;
  onRetry: () => void;
}) {
  const t = useTranslations('meet.call.workspace_items.stage');
  switch (state.kind) {
    case 'idle':
    case 'conflict':
      return null;
    case 'pending':
    case 'saving':
    case 'saved':
      return <DocSaveIndicator saved={state.kind === 'saved'} />;
    case 'error':
      return (
        <div
          role="alert"
          className="flex items-center justify-end gap-2 text-destructive text-xs"
        >
          {t('save_failed')}
          <Button
            type="button"
            size="compact"
            variant="outline"
            onClick={onRetry}
          >
            {t('retry_save')}
          </Button>
        </div>
      );
  }
}

/**
 * Saving and Saved as one icon: in the pane's header row beside the other
 * actions, or on its own line outside a pane. The words stay for screen
 * readers and the tooltip.
 */
function DocSaveIndicator({ saved }: { saved: boolean }) {
  const t = useTranslations('meet.call.workspace_items.stage');
  const pane = useActivityPane();
  const label = saved ? t('saved') : t('saving');
  const indicator = (
    <span
      role="status"
      title={label}
      data-slot="doc-save-indicator"
      className="inline-grid size-8 shrink-0 place-items-center text-muted-foreground"
    >
      {saved ? (
        <CloudCheck aria-hidden="true" className="size-4" />
      ) : (
        <Loader2
          aria-hidden="true"
          className="size-4 animate-spin motion-reduce:animate-none"
        />
      )}
      <span className="sr-only">{label}</span>
    </span>
  );
  if (pane?.headerSlot) return <PaneHeaderExtras status={indicator} />;
  return <div className="self-end">{indicator}</div>;
}
