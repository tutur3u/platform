'use client';

import { useQuery } from '@tanstack/react-query';
import { LayoutGrid, Plus } from '@tuturuuu/icons';
import {
  joinMeetWhiteboard,
  type MeetWhiteboardJoin,
  type MeetWhiteboardRole,
} from '@tuturuuu/internal-api/meet-whiteboard';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { type WhiteboardPresenceMember } from '@tuturuuu/whiteboard';
import { WhiteboardEditor } from '@tuturuuu/whiteboard/react';
import { useTheme } from 'next-themes';
import { useLocale, useTranslations } from 'next-intl';
import { type RefObject, useMemo, useRef, useState } from 'react';
import { useActivityPane } from '../stage-layout/activity-pane-context';
import {
  ActivityStatus,
  PaneHeaderExtras,
  usePaneHeaderTitle,
} from '../stage-layout/activity-shell';
import { BoardError } from './board-error';
import { type BoardFollow, usePublishBoard } from './board-follow';
import { createBoardSocketTransport } from './socket-transport';

type Connection = 'connecting' | 'live' | 'offline' | 'failed';

/**
 * One linked board: the Excalidraw editor on the room's whiteboard socket.
 * Its name and actions sit in the pane's title row.
 * The first ticket comes from the query; later renewals ask the Meet API again,
 * which rechecks access each time.
 */
export function BoardRoom({
  meetingId,
  boardId,
  title,
  onBack,
  onClosed,
  onCreate,
  createRef,
  follow,
}: {
  meetingId: string;
  boardId: string;
  title: string;
  onBack: () => void;
  onClosed: () => void;
  onCreate?: () => void;
  /** The canvas New board button, where the create dialog returns focus. */
  createRef?: RefObject<HTMLButtonElement | null>;
  follow?: BoardFollow;
}) {
  const t = useTranslations('meet.collaboration');
  const { resolvedTheme } = useTheme();
  const first = useQuery({
    queryKey: ['meeting-whiteboard-session', meetingId, boardId],
    queryFn: () => joinMeetWhiteboard(meetingId, boardId),
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  if (first.error)
    return (
      <BoardError
        error={first.error}
        onRetry={() => void first.refetch()}
        onBack={onBack}
      />
    );
  if (!first.data)
    return (
      <p role="status" className="px-6 py-4 text-muted-foreground text-sm">
        {t('board_connecting')}
      </p>
    );
  return (
    <LiveBoard
      meetingId={meetingId}
      boardId={boardId}
      title={title}
      initial={first.data}
      dark={resolvedTheme === 'dark'}
      onBack={onBack}
      onClosed={onClosed}
      onCreate={onCreate}
      createRef={createRef}
      follow={follow}
    />
  );
}

function LiveBoard({
  meetingId,
  boardId,
  title,
  initial,
  dark,
  onBack,
  onClosed,
  onCreate,
  createRef,
  follow,
}: {
  meetingId: string;
  boardId: string;
  title: string;
  initial: MeetWhiteboardJoin;
  dark: boolean;
  onBack: () => void;
  onClosed: () => void;
  onCreate?: () => void;
  createRef?: RefObject<HTMLButtonElement | null>;
  follow?: BoardFollow;
}) {
  const t = useTranslations('meet.collaboration');
  const locale = useLocale();
  // The board's name is the pane's title, so the canvas needs no second bar.
  const pane = useActivityPane();
  usePaneHeaderTitle(title);
  const [role, setRole] = useState<MeetWhiteboardRole>(initial.role);
  const [members, setMembers] = useState<WhiteboardPresenceMember[]>([]);
  const [connection, setConnection] = useState<Connection>('connecting');
  const [failed, setFailed] = useState(false);
  // Each ticket carries a fresh signed claim, so the room only hears about a
  // board this person joined, and never one whose connection failed.
  const [claim, setClaim] = useState(initial.presenceClaim ?? null);
  usePublishBoard(follow, failed ? null : claim);
  const unused = useRef<MeetWhiteboardJoin | null>(initial);
  const closedRef = useRef(onClosed);
  closedRef.current = onClosed;
  const transport = useMemo(() => {
    const next = createBoardSocketTransport({
      join: async () => {
        const ready =
          unused.current ?? (await joinMeetWhiteboard(meetingId, boardId));
        unused.current = null;
        setClaim(ready.presenceClaim ?? null);
        return ready;
      },
      onRole: setRole,
      onClosed: () => closedRef.current(),
      onFailed: () => setFailed(true),
      onRejected: (reason) =>
        toast.error(
          t(reason === 'unsupported' ? 'board_unsupported' : 'board_full')
        ),
    });
    next.subscribePresence(setMembers);
    return next;
  }, [meetingId, boardId]);
  const user = useMemo(
    () => ({ id: initial.user.id, displayName: initial.user.displayName }),
    [initial.user.id, initial.user.displayName]
  );
  const live = connection === 'live';
  const iconOnly = pane?.sizeClass !== 'wide';
  const actions = (
    <>
      {/* Silent while the board is connected; only trouble needs a word. */}
      <span role="status">
        {!live && (
          <ActivityStatus>
            {t(`board_${failed ? 'failed' : connection}`)}
          </ActivityStatus>
        )}
      </span>
      {role === 'view' && (
        <Badge variant="secondary">{t('board_view_only')}</Badge>
      )}
      {onCreate && (
        <Button
          ref={createRef}
          type="button"
          size={iconOnly ? 'icon' : 'sm'}
          variant="ghost"
          aria-label={t('board_start_fresh')}
          title={t('board_start_fresh')}
          onClick={onCreate}
        >
          <Plus aria-hidden="true" className="h-4 w-4" />
          {!iconOnly && t('board_start_fresh')}
        </Button>
      )}
      <Button
        type="button"
        size={iconOnly ? 'icon' : 'sm'}
        variant="ghost"
        aria-label={t('board_all')}
        title={t('board_all')}
        onClick={onBack}
      >
        <LayoutGrid aria-hidden="true" className="h-4 w-4" />
        {!iconOnly && t('board_all')}
      </Button>
    </>
  );
  return (
    // Excalidraw pans with Space-drag.
    <div className="flex h-full min-h-0 flex-col" data-owns-space>
      {pane ? (
        <PaneHeaderExtras actions={actions} />
      ) : (
        <header className="flex shrink-0 items-center gap-2 border-border border-b px-3 py-1">
          <h2 className="min-w-0 flex-1 truncate font-semibold text-sm">
            {title}
          </h2>
          {actions}
        </header>
      )}
      <div className="min-h-0 flex-1">
        <WhiteboardEditor
          locale={locale}
          theme={dark ? 'dark' : 'light'}
          readOnly={role === 'view'}
          collaboration={{ transport, user, presence: members }}
          onStatusChange={(status) => {
            if (status.isConnected) setFailed(false);
            setConnection(status.isConnected ? 'live' : 'offline');
          }}
          fallback={
            <p className="px-6 py-4 text-muted-foreground text-sm">
              {t('board_connecting')}
            </p>
          }
        />
      </div>
    </div>
  );
}
