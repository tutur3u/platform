'use client';

import type { MeetWhiteboardGuestAccess } from '@tuturuuu/internal-api/meet-whiteboard';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import {
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import { type FormEvent, useId, useState } from 'react';
import { useActivityModalOpen } from '../stage-layout/activity-pane-context';
import { ActivitySelect } from '../stage-layout/activity-select';
import { GuestAccessSelect } from './board-picker';
import { returnFocusTo } from './return-focus';

type LinkBoard = (boardId: string, access: MeetWhiteboardGuestAccess) => void;

/** Adds an existing workspace whiteboard to the meeting; hosts and admins only. */
export function BoardLinkDialog({
  open,
  onOpenChange,
  available,
  pending,
  drawHeld = false,
  onLink,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  available: readonly { id: string; title: string }[];
  pending: boolean;
  /** Guest drawing is held, so `draw` boards are view-only for guests. */
  drawHeld?: boolean;
  onLink: LinkBoard;
  /** Where focus goes when the dialog is dismissed. */
  returnFocus: () => HTMLElement | null;
}) {
  const t = useTranslations('meet.collaboration');
  const visible = useActivityModalOpen(open);
  return (
    <Dialog
      open={visible}
      onOpenChange={(next) => {
        if (next || !pending) onOpenChange(next);
      }}
    >
      <LocalizedDialogContent
        className="sm:max-w-md"
        {...returnFocusTo(returnFocus)}
      >
        <DialogHeader>
          <DialogTitle>{t('board_link_title')}</DialogTitle>
          <DialogDescription>{t('board_link_description')}</DialogDescription>
        </DialogHeader>
        {/* Mounts with the dialog, so each opening starts empty. */}
        <BoardLinkForm
          available={available}
          pending={pending}
          drawHeld={drawHeld}
          onCancel={() => onOpenChange(false)}
          onLink={onLink}
        />
      </LocalizedDialogContent>
    </Dialog>
  );
}

function BoardLinkForm({
  available,
  pending,
  drawHeld,
  onCancel,
  onLink,
}: {
  available: readonly { id: string; title: string }[];
  pending: boolean;
  drawHeld: boolean;
  onCancel: () => void;
  onLink: LinkBoard;
}) {
  const t = useTranslations('meet.collaboration');
  const pickId = useId();
  const [boardId, setBoardId] = useState('');
  const [access, setAccess] = useState<MeetWhiteboardGuestAccess>('view');
  // A refresh drops boards someone else linked meanwhile; the choice clears
  // for good, so it never comes back if that board is later unlinked.
  const chosen = available.some((board) => board.id === boardId) ? boardId : '';
  if (boardId && !chosen) setBoardId('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (chosen && !pending) onLink(chosen, access);
  };
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <div className="grid gap-1.5">
        <Label htmlFor={pickId}>{t('board_pick')}</Label>
        <ActivitySelect value={chosen} onValueChange={setBoardId}>
          <SelectTrigger id={pickId}>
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
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium">{t('board_guests')}</span>
        <GuestAccessSelect
          value={access}
          label={t('board_guests')}
          disabled={pending}
          drawHeld={drawHeld}
          onChange={setAccess}
        />
      </div>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={onCancel}
        >
          {t('board_cancel')}
        </Button>
        <Button type="submit" disabled={!chosen || pending}>
          {t('board_link')}
        </Button>
      </DialogFooter>
    </form>
  );
}
