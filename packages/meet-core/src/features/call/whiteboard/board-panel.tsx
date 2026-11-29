'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  listMeetWhiteboards,
  type MeetWhiteboardGuestAccess,
  updateMeetWhiteboards,
} from '@tuturuuu/internal-api/meet-whiteboard';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { BoardError, boardErrorStatus } from './board-error';
import { BoardManage } from './board-manage';
import { BoardPicker } from './board-picker';
import { BOARD_LIST_REFRESH_MS } from './board-refresh';
import { BoardRoom } from './board-room';

/**
 * The saved whiteboard activity: auto-creates or reuses the meeting/series
 * whiteboard on open so managers land directly on a live canvas, while letting
 * them switch to another linked/workspace board or start a fresh one.
 */
export function BoardPanel({
  meetingId,
  accountId,
  admitted = true,
  meetingName,
}: {
  meetingId: string;
  accountId: string;
  admitted?: boolean;
  meetingName?: string;
}) {
  const t = useTranslations('meet.collaboration');
  const client = useQueryClient();
  const key = ['meeting-whiteboards', meetingId, accountId];
  const scopeKey = `${meetingId}:${accountId}`;
  const ensuredScopeRef = useRef<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showPicker, setShowPicker] = useState(false);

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
  const resolvedId = showPicker
    ? null
    : (selectedId ?? list.data?.activeBoardId ?? links[0]?.boardId ?? null);
  const active = resolvedId
    ? links.find((link) => link.boardId === resolvedId)
    : undefined;

  const showAllBoards = () => {
    setShowPicker(true);
    void client.invalidateQueries({ queryKey: key });
  };
  const openBoard = (boardId: string) => {
    setSelectedId(boardId);
    setShowPicker(false);
  };
  const startFreshBoard = () => {
    const nextIndex = links.length + 1;
    const baseTitle = meetingName?.trim() || t('board_default_title');
    const title = t('board_numbered_title', {
      title: baseTitle,
      index: nextIndex,
    }).slice(0, 120);
    change.mutate(
      { action: 'create', title, guestAccess: 'view' },
      {
        onSuccess: (done) => {
          setSelectedId(done.boardId);
          setShowPicker(false);
        },
      }
    );
  };

  if (active)
    return (
      <section className="h-full min-h-0 bg-background">
        <BoardRoom
          meetingId={meetingId}
          boardId={active.boardId}
          title={active.title}
          canManage={list.data?.canManage ?? false}
          creatingFresh={change.isPending}
          onBack={showAllBoards}
          onClosed={() => {
            setSelectedId(null);
            setShowPicker(true);
            void client.invalidateQueries({ queryKey: key });
          }}
          onCreateFresh={list.data?.canManage ? startFreshBoard : undefined}
        />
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
  const { canManage, available } = list.data;
  // Only a server that says guest drawing is held labels `draw` that way.
  const drawHeld = list.data.guestDraw === false;
  return (
    <section className="flex h-full min-h-0 flex-col gap-4 overflow-auto bg-background p-3 sm:p-4">
      <h2 className="font-semibold text-sm">{t('board_list_title')}</h2>
      <BoardPicker
        links={links}
        canManage={canManage}
        pending={change.isPending}
        drawHeld={drawHeld}
        onOpen={openBoard}
        onGuestAccess={(boardId, guestAccess) =>
          change.mutate({ action: 'guest-access', boardId, guestAccess })
        }
        onUnlink={(boardId) => {
          if (selectedId === boardId) setSelectedId(null);
          change.mutate({ action: 'unlink', boardId });
        }}
      />
      {canManage && (
        <BoardManage
          available={available}
          pending={change.isPending}
          drawHeld={drawHeld}
          onLink={(boardId, guestAccess: MeetWhiteboardGuestAccess) =>
            change.mutate(
              { action: 'link', boardId, guestAccess },
              { onSuccess: () => openBoard(boardId) }
            )
          }
          onCreate={(title, guestAccess) =>
            change.mutate(
              { action: 'create', title, guestAccess },
              { onSuccess: (done) => openBoard(done.boardId) }
            )
          }
        />
      )}
    </section>
  );
}
