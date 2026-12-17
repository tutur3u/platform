'use client';

import { useMutation } from '@tanstack/react-query';
import {
  Check,
  Copy,
  Eye,
  Info,
  Leaf,
  Loader2,
  Pencil,
  X,
} from '@tuturuuu/icons';
import { renameMeetCall } from '@tuturuuu/internal-api';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@tuturuuu/ui/drawer';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Separator } from '@tuturuuu/ui/separator';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type ReactNode, useId, useRef, useState } from 'react';
import {
  isStoredDefaultMeetingName,
  MEETING_NAME_MAX_LENGTH,
} from '../lib/meeting-display-name';
import { buildJoinUrl, encodeRoomCode } from '../lib/room-code';
import { usePhoneViewport } from '../phone/use-phone-chrome';
import { useCallShortLinks } from './call-short-link-context';
import { MeetingActionHint } from './meeting-action-hint';
import { useMeetingInfoRequest } from './meeting-info-request';
import { returnFocusToVisible } from './more-focus';
import { topBarButtonClass, topBarIconClass } from './top-bar-button';

type TitleEditState = { kind: 'viewing' } | { kind: 'editing'; draft: string };

async function copyText(text: string, ok: string, failed: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(ok);
  } catch {
    toast.error(failed);
  }
}

/**
 * Icon-only top-bar info button that opens the Meeting Info dialog on desktop
 * or bottom sheet on mobile. Displays the meeting title read-only by default,
 * gates inline editing behind the existing rename permission, saves
 * optimistically with rollback on error, and surfaces cheap already-available
 * meeting details (join link copy, room code, and room mode badges).
 */
export function MeetingInfoButton({
  meetingId,
  title,
  canManage,
  renameRestricted = false,
  onRenamed,
  solo = false,
  presenceOnly = false,
  roomTime,
}: {
  meetingId: string;
  title: string;
  canManage: boolean;
  renameRestricted?: boolean;
  onRenamed: (title: string) => void;
  solo?: boolean;
  presenceOnly?: boolean;
  /** The room's time left, limit and plan while the bar hides the clock. */
  roomTime?: ReactNode;
}) {
  const t = useTranslations('meet.call');
  const phone = usePhoneViewport();
  const inputId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const shortLinks = useCallShortLinks();

  const [open, setOpen] = useState(false);
  useMeetingInfoRequest(() => setOpen(true));
  const [editState, setEditState] = useState<TitleEditState>({
    kind: 'viewing',
  });
  const [optimistic, setOptimistic] = useState<{
    previous: string;
    name: string;
  } | null>(null);

  const displayed = optimistic?.previous === title ? optimistic.name : title;
  const canEdit = canManage && !renameRestricted;

  const { isPending: saving, mutate: saveRename } = useMutation({
    mutationKey: ['meet-call-title', meetingId],
    mutationFn: ({ name }: { name: string; previousTitle: string }) =>
      renameMeetCall(meetingId, name),
    onMutate: ({ name, previousTitle }) => {
      setOptimistic({ previous: previousTitle, name });
      setEditState({ kind: 'viewing' });
    },
    onError: () => {
      setOptimistic(null);
      toast.error(t('title_save_failed'));
    },
    onSuccess: ({ name }, { previousTitle }) => {
      setOptimistic({ previous: previousTitle, name });
      onRenamed(name);
    },
  });

  const handleOpenChange = (next: boolean) => {
    if (!next && saving) return;
    setOpen(next);
    if (!next) {
      setEditState({ kind: 'viewing' });
    }
  };

  const startEditing = () => {
    if (!canEdit || saving) return;
    setEditState({
      kind: 'editing',
      draft: isStoredDefaultMeetingName(displayed) ? '' : displayed,
    });
  };

  const cancelEditing = () => {
    setEditState({ kind: 'viewing' });
  };

  const submitEditing = () => {
    if (editState.kind !== 'editing' || saving) return;
    const next = editState.draft.trim();
    if (!next) return;
    if (next === displayed) {
      setEditState({ kind: 'viewing' });
      return;
    }
    saveRename({ name: next, previousTitle: title });
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const roomCode = (() => {
    try {
      return encodeRoomCode(meetingId);
    } catch {
      return null;
    }
  })();
  const joinUrl = (() => {
    if (shortLinks?.current?.url) return shortLinks.current.url;
    if (!origin || !roomCode) return '';
    try {
      return buildJoinUrl(origin, meetingId);
    } catch {
      return '';
    }
  })();

  const body = (
    <div className="min-w-0 space-y-4">
      <div className="min-w-0 space-y-2">
        <div className="flex items-center justify-between gap-2">
          {editState.kind === 'editing' ? (
            <Label htmlFor={inputId}>{t('meeting_title')}</Label>
          ) : (
            <span className="font-medium text-muted-foreground text-xs">
              {t('meeting_title')}
            </span>
          )}
          {canEdit && editState.kind === 'viewing' && (
            <Button
              disabled={saving}
              onClick={startEditing}
              shape="pill"
              size="sm"
              type="button"
              variant="outline"
            >
              <Pencil aria-hidden="true" className="size-3.5" />
              {t('meeting_info.edit')}
            </Button>
          )}
        </div>

        {editState.kind === 'editing' ? (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              submitEditing();
            }}
          >
            <Input
              aria-label={t('meeting_title')}
              autoFocus
              disabled={saving}
              id={inputId}
              maxLength={MEETING_NAME_MAX_LENGTH}
              onChange={(event) =>
                setEditState({ kind: 'editing', draft: event.target.value })
              }
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  cancelEditing();
                }
              }}
              placeholder={t('meeting_title_placeholder')}
              value={editState.draft}
            />
            <div className="flex justify-end gap-2">
              <Button
                disabled={saving}
                onClick={cancelEditing}
                shape="pill"
                size="sm"
                type="button"
                variant="ghost"
              >
                <X aria-hidden="true" className="size-4" />
                {t('cancel')}
              </Button>
              <Button
                disabled={saving || !editState.draft.trim()}
                shape="pill"
                size="sm"
                type="submit"
              >
                {saving ? (
                  <Loader2
                    aria-hidden="true"
                    className="size-4 animate-spin motion-reduce:animate-none"
                  />
                ) : (
                  <Check aria-hidden="true" className="size-4" />
                )}
                {t(saving ? 'saving_title' : 'save_title')}
              </Button>
            </div>
          </form>
        ) : (
          <div className="rounded-xl border border-border/80 bg-muted/40 px-3 py-2.5">
            <p
              className="break-words font-medium text-foreground text-sm"
              data-slot="meeting-info-title"
            >
              {displayed}
            </p>
            {saving && (
              <p className="mt-1 inline-flex items-center gap-1.5 text-muted-foreground text-xs">
                <Loader2
                  aria-hidden="true"
                  className="size-3 animate-spin motion-reduce:animate-none"
                />
                {t('saving_title')}
              </p>
            )}
          </div>
        )}

        {renameRestricted && (
          <p className="text-muted-foreground text-xs">
            {t('room_admin_workspace_required')}
          </p>
        )}
      </div>

      {(solo || presenceOnly) && (
        <div className="flex flex-wrap gap-2">
          {solo && (
            <Badge variant="secondary">
              <Leaf aria-hidden="true" className="size-3.5" />
              {t('solo_mode')}
            </Badge>
          )}
          {presenceOnly && (
            <Badge variant="secondary">
              <Eye aria-hidden="true" className="size-3.5" />
              {t('presence_only')}
            </Badge>
          )}
        </div>
      )}

      {roomTime}

      {(joinUrl || roomCode) && (
        <>
          <Separator />

          <div className="min-w-0 space-y-2">
            {joinUrl && (
              <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-border/80 bg-muted/30 py-1.5 pr-1.5 pl-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-muted-foreground text-xs">
                    {t('share.link')}
                  </p>
                  <p className="truncate text-foreground text-xs">{joinUrl}</p>
                </div>
                <Button
                  aria-label={t('share.copy_link')}
                  className="shrink-0"
                  onClick={() =>
                    void copyText(
                      joinUrl,
                      t('share.link_copied'),
                      t('share.copy_failed')
                    )
                  }
                  shape="pill"
                  size="icon"
                  type="button"
                  variant="ghost"
                >
                  <Copy aria-hidden="true" className="size-4" />
                </Button>
              </div>
            )}

            {roomCode && (
              <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-border/80 bg-muted/30 py-1.5 pr-1.5 pl-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-muted-foreground text-xs">
                    {t('meeting_code')}
                  </p>
                  <p className="truncate font-mono text-foreground text-xs tracking-wider">
                    {roomCode}
                  </p>
                </div>
                <Button
                  aria-label={t('share.copy_code')}
                  className="shrink-0"
                  onClick={() =>
                    void copyText(
                      roomCode,
                      t('share.code_copied'),
                      t('share.copy_failed')
                    )
                  }
                  shape="pill"
                  size="icon"
                  type="button"
                  variant="ghost"
                >
                  <Copy aria-hidden="true" className="size-4" />
                </Button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );

  // Opened from More, the dialog returns focus there when this is hidden.
  const restoreFocus = (event: Event) =>
    returnFocusToVisible(event, triggerRef.current);
  const triggerButton = (
    <button
      aria-label={t('meeting_info.button')}
      className={topBarButtonClass}
      data-slot="meeting-info-trigger"
      ref={triggerRef}
      type="button"
    >
      <Info aria-hidden="true" className={topBarIconClass} />
    </button>
  );

  if (phone) {
    return (
      <Drawer onOpenChange={handleOpenChange} open={open}>
        <MeetingActionHint label={t('meeting_info.button')}>
          <DrawerTrigger asChild>{triggerButton}</DrawerTrigger>
        </MeetingActionHint>
        <DrawerContent
          onCloseAutoFocus={restoreFocus}
          onEscapeKeyDown={(event) => {
            if (editState.kind === 'editing') {
              event.preventDefault();
              cancelEditing();
            }
          }}
        >
          <DrawerHeader>
            <DrawerTitle>{t('meeting_info.title')}</DrawerTitle>
            <DrawerDescription className="sr-only">
              {displayed}
            </DrawerDescription>
          </DrawerHeader>
          <div className="px-4 pb-6">{body}</div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <MeetingActionHint label={t('meeting_info.button')}>
        <DialogTrigger asChild>{triggerButton}</DialogTrigger>
      </MeetingActionHint>
      <LocalizedDialogContent
        className="min-w-0 sm:max-w-md [&>*]:min-w-0"
        onCloseAutoFocus={restoreFocus}
        onEscapeKeyDown={(event) => {
          if (editState.kind === 'editing') {
            event.preventDefault();
            cancelEditing();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('meeting_info.title')}</DialogTitle>
          <DialogDescription className="sr-only">{displayed}</DialogDescription>
        </DialogHeader>
        {body}
      </LocalizedDialogContent>
    </Dialog>
  );
}
