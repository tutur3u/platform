'use client';

import { Loader2, Square, Users, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';

/**
 * The pane's close control, the last one in its header. With others in the
 * room and a close for everyone on offer, it asks: close for me, close for
 * everyone, or (while a poll or attempt runs) stop it and close for
 * everyone. The choice acts at once, with no second confirmation. Alone, it
 * closes for everyone at once, stopping what runs first; without a close for
 * everyone, it closes for this person. Without `onClose` (while following)
 * the menu offers only the closes for everyone. Whichever close is chosen, one
 * that would drop this person's unsaved edits asks first.
 */
export function PaneCloseMenu({
  title,
  solo = false,
  onClose,
  onCloseForEveryone,
  onStopAndClose,
  stopping = false,
  unsaved = false,
  openTitle = title,
}: {
  title: string;
  /** Nobody else is in the room. */
  solo?: boolean;
  onClose?: () => void;
  /**
   * Hosts and co-hosts only: closes this activity for everyone in the room. It may
   * settle false when the room declines, for example during its cooldown.
   */
  onCloseForEveryone?: () => void | Promise<boolean>;
  /** Present while the activity runs something its host can stop. */
  onStopAndClose?: () => void;
  /** A stop chosen for this activity has not settled; nothing else is taken. */
  stopping?: boolean;
  /** This person's edits here are not saved. */
  unsaved?: boolean;
  /** What the activity has open, such as a Sheet's name. */
  openTitle?: string;
}) {
  const t = useTranslations('meet.call.stage_layout');
  const [open, setOpen] = useState(false);
  // The activity whose close the room has yet to answer: a second tap on it
  // sends nothing, while another tab in the pane can still be closed.
  const closing = useRef<string | null>(null);
  const closeForEveryone = async () => {
    if (closing.current === title) return;
    closing.current = title;
    try {
      if ((await onCloseForEveryone?.()) === false)
        toast.error(t('close_failed', { title }));
    } finally {
      if (closing.current === title) closing.current = null;
    }
  };
  // The close waiting for an answer. Saving while it is asked settles it, and a
  // close chosen alone never applies to someone who joined since.
  const [asking, setAsking] = useState<{
    close: () => void;
    solo: boolean;
  } | null>(null);
  if (asking && (!unsaved || (asking.solo && !solo))) setAsking(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const run = (close: () => void) =>
    unsaved ? setAsking({ close, solo }) : close();
  const label = t('close', { title });
  const direct = solo || !onCloseForEveryone;
  // One tap closes only this person's view, so the tooltip says whose.
  const tooltip = onCloseForEveryone ? label : t('close_for_me');
  const trigger = (
    <Button
      ref={triggerRef}
      type="button"
      size="icon"
      variant="ghost"
      shape="pill"
      className="size-8 shrink-0 pointer-coarse:size-11"
      aria-label={label}
      title={tooltip}
      disabled={stopping}
      onClick={
        direct
          ? () => {
              if (solo && onStopAndClose) run(onStopAndClose);
              else if (solo && onCloseForEveryone)
                run(() => void closeForEveryone());
              else if (onClose) run(onClose);
            }
          : undefined
      }
    >
      {stopping ? (
        <Loader2 aria-hidden="true" className="size-4 animate-spin" />
      ) : (
        <X aria-hidden="true" className="size-4" />
      )}
    </Button>
  );
  const question = (
    <Dialog open={asking !== null} onOpenChange={() => setAsking(null)}>
      <DialogContent
        role="alertdialog"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          triggerRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('close_unsaved_title')}</DialogTitle>
          <DialogDescription>
            {t('close_unsaved_description', { title: openTitle })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              {t('keep_editing')}
            </Button>
          </DialogClose>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              setAsking(null);
              asking?.close();
            }}
          >
            {t('close_unsaved')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  if (direct)
    return (
      <>
        {trigger}
        {question}
      </>
    );
  return (
    <>
      <DropdownMenu
        open={open && !stopping}
        onOpenChange={(next) => setOpen(next && !stopping)}
      >
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          {onClose && (
            <DropdownMenuItem
              onSelect={() => {
                setOpen(false);
                run(onClose);
              }}
            >
              <X aria-hidden="true" />
              {t('close_for_me')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              setOpen(false);
              run(() => void closeForEveryone());
            }}
          >
            <Users aria-hidden="true" />
            {t('close_for_everyone')}
          </DropdownMenuItem>
          {onStopAndClose && (
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => {
                setOpen(false);
                run(onStopAndClose);
              }}
            >
              <Square aria-hidden="true" />
              {t('stop_and_close_for_everyone')}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {question}
    </>
  );
}
