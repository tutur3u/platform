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
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { useTranslations } from 'next-intl';
import { type FormEvent, useId, useState } from 'react';
import { useActivityModalOpen } from '../stage-layout/activity-pane-context';
import { GuestAccessSelect } from './board-picker';
import { returnFocusTo } from './return-focus';

type CreateBoard = (title: string, access: MeetWhiteboardGuestAccess) => void;

/** Names a new board and sets its guest access before creating it. */
export function BoardCreateDialog({
  open,
  onOpenChange,
  suggestedTitle,
  pending,
  drawHeld = false,
  onCreate,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The name the form starts from; the person may change it. */
  suggestedTitle: string;
  pending: boolean;
  /** Guest drawing is held, so `draw` boards are view-only for guests. */
  drawHeld?: boolean;
  onCreate: CreateBoard;
  /** The button that opened the dialog, which gets focus when it is dismissed. */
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
          <DialogTitle>{t('board_start_fresh')}</DialogTitle>
          <DialogDescription>{t('board_create_description')}</DialogDescription>
        </DialogHeader>
        {/* Mounts with the dialog, so each opening starts from the suggestion. */}
        <BoardCreateForm
          suggestedTitle={suggestedTitle}
          pending={pending}
          drawHeld={drawHeld}
          onCancel={() => onOpenChange(false)}
          onCreate={onCreate}
        />
      </LocalizedDialogContent>
    </Dialog>
  );
}

function BoardCreateForm({
  suggestedTitle,
  pending,
  drawHeld,
  onCancel,
  onCreate,
}: {
  suggestedTitle: string;
  pending: boolean;
  drawHeld: boolean;
  onCancel: () => void;
  onCreate: CreateBoard;
}) {
  const t = useTranslations('meet.collaboration');
  const titleId = useId();
  const [title, setTitle] = useState(suggestedTitle);
  const [access, setAccess] = useState<MeetWhiteboardGuestAccess>('view');
  const name = title.trim();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name && !pending) onCreate(name, access);
  };
  return (
    <form className="grid gap-4" onSubmit={submit}>
      <div className="grid gap-1.5">
        <Label htmlFor={titleId}>{t('board_new_title')}</Label>
        <Input
          id={titleId}
          value={title}
          maxLength={120}
          placeholder={t('board_new_placeholder')}
          onChange={(event) => setTitle(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
        />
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
        <Button type="submit" disabled={!name || pending}>
          {t('board_create')}
        </Button>
      </DialogFooter>
    </form>
  );
}
