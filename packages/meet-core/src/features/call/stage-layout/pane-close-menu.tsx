'use client';

import { Loader2, Square, Users, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/**
 * The pane's close control. With others in the room it asks: close for me,
 * close for everyone, or (while a poll or attempt runs) stop it and close
 * for everyone. Alone, it closes for everyone at once, stopping what runs
 * first, because there is nobody else to ask about.
 */
export function PaneCloseMenu({
  title,
  solo = false,
  onClose,
  onCloseForEveryone,
  onStopAndClose,
  stopping = false,
}: {
  title: string;
  /** Nobody else is in the room. */
  solo?: boolean;
  onClose: () => void;
  /**
   * Hosts and co-hosts only: closes this activity for everyone in the room. It may
   * settle false when the room declines, for example during its cooldown.
   */
  onCloseForEveryone?: () => void | Promise<boolean>;
  /** Present while the activity runs something its host can stop. */
  onStopAndClose?: () => void;
  /** A stop chosen for this activity has not settled; nothing else is taken. */
  stopping?: boolean;
}) {
  const t = useTranslations('meet.call.stage_layout');
  const [open, setOpen] = useState(false);
  const closeForEveryone = async () => {
    if ((await onCloseForEveryone?.()) === false)
      toast.error(t('close_failed', { title }));
  };
  const label = t('close', { title });
  const trigger = (
    <Button
      type="button"
      size="icon"
      variant="ghost"
      shape="pill"
      className="size-8 shrink-0 text-muted-foreground hover:text-foreground pointer-coarse:size-11"
      aria-label={label}
      title={label}
      disabled={stopping}
      onClick={
        solo
          ? () => {
              if (onStopAndClose) onStopAndClose();
              else if (onCloseForEveryone) void closeForEveryone();
              else onClose();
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
  if (solo) return trigger;
  return (
    <DropdownMenu
      open={open && !stopping}
      onOpenChange={(next) => setOpen(next && !stopping)}
    >
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuItem
          onSelect={() => {
            setOpen(false);
            onClose();
          }}
        >
          <X aria-hidden="true" />
          {t('close_for_me')}
        </DropdownMenuItem>
        {onCloseForEveryone && (
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              setOpen(false);
              void closeForEveryone();
            }}
          >
            <Users aria-hidden="true" />
            {t('close_for_everyone')}
          </DropdownMenuItem>
        )}
        {onCloseForEveryone && onStopAndClose && (
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              setOpen(false);
              onStopAndClose();
            }}
          >
            <Square aria-hidden="true" />
            {t('stop_and_close_for_everyone')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
