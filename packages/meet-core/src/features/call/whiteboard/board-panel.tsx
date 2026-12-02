'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listMeetWhiteboards,
  updateMeetWhiteboards,
} from '@tuturuuu/internal-api/meet-whiteboard';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { BoardCreateDialog } from './board-create-dialog';
import { BoardError, boardErrorStatus } from './board-error';
import {
  type BoardFollow,
  boardForKey,
  useStartBoardKey,
} from './board-follow';
import { BoardList } from './board-list';
import { BOARD_LIST_REFRESH_MS } from './board-refresh';
import { BoardRoom } from './board-room';

/**
 * The saved whiteboard activity: auto-creates or reuses the meeting/series
 * whiteboard on open so managers land directly on a live canvas, while letting
 * them switch to another linked/workspace board or create one in a dialog.
 * It opens on the board the room's lead has open, where this person may see it.
 */
export function BoardPanel({
  meetingId,
  accountId,
  admitted = true,
  meetingName,
  follow,
}: {
  meetingId: string;
  accountId: string;
  admitted?: boolean;
  meetingName?: string;
  follow?: BoardFollow;
}) {
  const t = useTranslations('meet.collaboration');
  const client = useQueryClient();
  const key = ['meeting-whiteboards', meetingId, accountId];
  const scopeKey = `${meetingId}:${accountId}`;
  const ensuredScopeRef = useRef<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [creating, setCreating] = useState(false);
  // The New board button on screen, in the list or on the canvas. Dismissing
  // the create dialog returns focus there, even after the pane switched views.
  const newBoardButton = useRef<HTMLButtonElement | null>(null);
  const openCreate = () => setCreating(true);
  const startKey = useStartBoardKey(follow);

  const list = useQuery({
    queryKey: key,
    queryFn: async () => {
      const current = await listMeetWhiteboards(meetingId);
      if (
        current.links.length === 0 &&
        current.canManage &&
        ensuredScopeRef.current !== scopeKey
      ) {
        ensuredScopeRef.current = scopeKey;
        try {
          const ensured = await updateMeetWhiteboards(meetingId, {
            action: 'ensure',
            title: meetingName?.trim() || t('board_default_title'),
          });
          const refreshed = await listMeetWhiteboards(meetingId);
          return {
            ...refreshed,
            activeBoardId: refreshed.activeBoardId ?? ensured.boardId,
          };
        } catch (error) {
          toast.error(
            t(
              boardErrorStatus(error) === 429
                ? 'board_rate_limited'
                : 'board_action_failed'
            )
          );
          return current;
        }
      }
      return current;
    },
    enabled: admitted,
    // The list follows a bounded poll only while the picker or waiting state is on screen.
    refetchInterval: (query) => {
      const links = query.state.data?.links ?? [];
      const hasActiveBoard = !showPicker && links.length > 0;
      return hasActiveBoard ? false : BOARD_LIST_REFRESH_MS;
    },
    refetchIntervalInBackground: false,
    retry: false,
  });

  const change = useMutation({
    mutationFn: (command: Parameters<typeof updateMeetWhiteboards>[1]) =>
      updateMeetWhiteboards(meetingId, command),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
    onError: (error) =>
      toast.error(
        t(
          boardErrorStatus(error) === 429
            ? 'board_rate_limited'
            : 'board_action_failed'
        )
      ),
  });

  const links = list.data?.links ?? [];
  // Only a board this person can list carries a key they can match.
  const followed = boardForKey(links, startKey);
  const resolvedId = showPicker
    ? null
    : (selectedId ??
      followed ??
      list.data?.activeBoardId ??
      links[0]?.boardId ??
      null);
  const active = resolvedId
    ? links.find((link) => link.boardId === resolvedId)
    : undefined;
  // Keep the board once it is on screen, so a later list refresh or a new
  // room board never swaps the canvas under someone working on it.
  if (active && !selectedId) setSelectedId(active.boardId);

  const showAllBoards = () => {
    setShowPicker(true);
    void client.invalidateQueries({ queryKey: key });
  };
  const openBoard = (boardId: string) => {
    setSelectedId(boardId);
    setShowPicker(false);
  };
  const canManage = list.data?.canManage ?? false;
  // Only a server that says guest drawing is held labels `draw` that way.
  const drawHeld = list.data?.guestDraw === false;
  const createDialog = canManage && (
    <BoardCreateDialog
      open={creating}
      onOpenChange={setCreating}
      suggestedTitle={t('board_numbered_title', {
        title: meetingName?.trim() || t('board_default_title'),
        index: links.length + 1,
      }).slice(0, 120)}
      pending={change.isPending}
      drawHeld={drawHeld}
      returnFocus={() => newBoardButton.current}
      onCreate={(title, guestAccess) =>
        change.mutate(
          { action: 'create', title, guestAccess },
          {
            onSuccess: (done) => {
              setCreating(false);
              openBoard(done.boardId);
            },
          }
        )
      }
    />
  );

  if (active)
    return (
      <section className="h-full min-h-0 bg-background">
        <BoardRoom
          meetingId={meetingId}
          boardId={active.boardId}
          title={active.title}
          follow={follow}
          onBack={showAllBoards}
          onClosed={() => {
            setSelectedId(null);
            setShowPicker(true);
            void client.invalidateQueries({ queryKey: key });
          }}
          onCreate={canManage ? openCreate : undefined}
          createRef={newBoardButton}
        />
        {createDialog}
      </section>
    );
  if (list.error)
    return (
      <BoardError
        error={list.error}
        onRetry={() => void list.refetch()}
        onBack={() => {
          setSelectedId(null);
          setShowPicker(false);
        }}
      />
    );
  if (!list.data)
    return (
      <p role="status" className="px-6 py-4 text-muted-foreground text-sm">
        {t('board_connecting')}
      </p>
    );
  return (
    <>
      <BoardList
        links={links}
        available={list.data.available}
        canManage={canManage}
        pending={change.isPending}
        drawHeld={drawHeld}
        onOpen={openBoard}
        onCreate={openCreate}
        createRef={newBoardButton}
        onLink={(boardId, guestAccess, done) =>
          change.mutate(
            { action: 'link', boardId, guestAccess },
            {
              onSuccess: () => {
                done();
                openBoard(boardId);
              },
            }
          )
        }
        onGuestAccess={(boardId, guestAccess) =>
          change.mutate({ action: 'guest-access', boardId, guestAccess })
        }
        onUnlink={(boardId) => {
          if (selectedId === boardId) setSelectedId(null);
          change.mutate({ action: 'unlink', boardId });
        }}
      />
      {createDialog}
    </>
  );
}
