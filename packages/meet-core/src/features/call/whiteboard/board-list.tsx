'use client';

import { Link2, Plus } from '@tuturuuu/icons';
import type {
  MeetWhiteboardGuestAccess,
  MeetWhiteboardLink,
} from '@tuturuuu/internal-api/meet-whiteboard';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { BoardLinkDialog } from './board-link-dialog';
import { BoardPicker } from './board-picker';

/**
 * The meeting's boards. Managers add one with New board or Link existing in
 * the title row; each opens a dialog, so the list itself holds no forms.
 */
export function BoardList({
  links,
  available,
  canManage,
  pending,
  drawHeld,
  onOpen,
  onCreate,
  onLink,
  onGuestAccess,
  onUnlink,
}: {
  links: readonly MeetWhiteboardLink[];
  /** Workspace whiteboards a manager may add to the meeting. */
  available: readonly { id: string; title: string }[];
  canManage: boolean;
  pending: boolean;
  drawHeld: boolean;
  onOpen: (boardId: string) => void;
  /** Opens the create dialog; `from` is the button that opened it. */
  onCreate: (from: HTMLElement) => void;
  /** Resolves once the board is linked, so the dialog can close. */
  onLink: (
    boardId: string,
    access: MeetWhiteboardGuestAccess,
    done: () => void
  ) => void;
  onGuestAccess: (boardId: string, value: MeetWhiteboardGuestAccess) => void;
  onUnlink: (boardId: string) => void;
}) {
  const t = useTranslations('meet.collaboration');
  const [linking, setLinking] = useState(false);
  const linkButton = useRef<HTMLButtonElement>(null);
  const createButton = useRef<HTMLButtonElement>(null);
  return (
    <section className="flex h-full min-h-0 flex-col gap-4 overflow-auto bg-background p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-sm">{t('board_list_title')}</h2>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            {available.length > 0 && (
              <Button
                ref={linkButton}
                size="sm"
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setLinking(true)}
              >
                <Link2 aria-hidden="true" className="h-4 w-4" />
                {t('board_link_existing')}
              </Button>
            )}
            <Button
              ref={createButton}
              size="sm"
              type="button"
              disabled={pending}
              onClick={(event) => onCreate(event.currentTarget)}
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              {t('board_start_fresh')}
            </Button>
          </div>
        )}
      </div>
      <BoardPicker
        links={links}
        canManage={canManage}
        pending={pending}
        drawHeld={drawHeld}
        onOpen={onOpen}
        onGuestAccess={onGuestAccess}
        onUnlink={onUnlink}
      />
      {canManage && (
        <BoardLinkDialog
          open={linking}
          onOpenChange={setLinking}
          available={available}
          pending={pending}
          drawHeld={drawHeld}
          onLink={(boardId, access) =>
            onLink(boardId, access, () => setLinking(false))
          }
          // Focus goes back to Link existing however it was activated; when a
          // refresh hid it (someone linked the last spare board), to New
          // board, which managers always have.
          returnFocus={() => linkButton.current ?? createButton.current}
        />
      )}
    </section>
  );
}
