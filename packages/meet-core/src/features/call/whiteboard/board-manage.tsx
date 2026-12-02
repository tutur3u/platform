'use client';

import { Link2 } from '@tuturuuu/icons';
import type { MeetWhiteboardGuestAccess } from '@tuturuuu/internal-api/meet-whiteboard';
import { Button } from '@tuturuuu/ui/button';
import {
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ActivitySelect } from '../stage-layout/activity-select';
import { GuestAccessSelect } from './board-picker';

/** Links an existing workspace whiteboard; hosts and admins only. */
export function BoardManage({
  available,
  pending,
  drawHeld = false,
  onLink,
}: {
  available: readonly { id: string; title: string }[];
  pending: boolean;
  /** Guest drawing is held, so `draw` boards are view-only for guests. */
  drawHeld?: boolean;
  onLink: (boardId: string, access: MeetWhiteboardGuestAccess) => void;
}) {
  const t = useTranslations('meet.collaboration');
  const [access, setAccess] = useState<MeetWhiteboardGuestAccess>('view');
  const [boardId, setBoardId] = useState('');
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <ActivitySelect value={boardId} onValueChange={setBoardId}>
          <SelectTrigger
            aria-label={t('board_pick')}
            className="h-9 min-w-48 flex-1"
          >
            <SelectValue placeholder={t('board_pick_placeholder')} />
          </SelectTrigger>
          <SelectContent>
            {available.map((board) => (
              <SelectItem key={board.id} value={board.id}>
                {board.title}
              </SelectItem>
            ))}
          </SelectContent>
        </ActivitySelect>
        <Button
          size="sm"
          disabled={!boardId || pending}
          onClick={() => {
            onLink(boardId, access);
            setBoardId('');
          }}
        >
          <Link2 className="h-4 w-4" />
          {t('board_link')}
        </Button>
      </div>
      <div className="flex items-center gap-2 text-muted-foreground text-xs">
        <span>{t('board_guests')}</span>
        <GuestAccessSelect
          value={access}
          label={t('board_guests')}
          drawHeld={drawHeld}
          onChange={setAccess}
        />
      </div>
    </div>
  );
}
