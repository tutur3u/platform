'use client';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
export function LeaveDialog({
  busy,
  guest = false,
  open,
  onOpenChange,
  onLeave,
  onEnd,
}: {
  open: boolean;
  busy?: boolean;
  /** A guest leaves alone, and asks to join again if they come back. */
  guest?: boolean;
  onOpenChange: (open: boolean) => void;
  onLeave: () => void;
  onEnd: () => void;
}) {
  const t = useTranslations('meet.call');
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) onOpenChange(value);
      }}
    >
      <LocalizedDialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('leave_choice_title')}</DialogTitle>
          <DialogDescription>
            {t(guest ? 'leave_guest_hint' : 'leave_choice_hint')}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Button
            disabled={busy}
            variant={guest ? 'destructive' : 'outline'}
            onClick={onLeave}
          >
            {t(guest ? 'leave' : 'leave_only')}
          </Button>
          {!guest && (
            <Button disabled={busy} variant="destructive" onClick={onEnd}>
              {t(busy ? 'ending_meeting' : 'end_for_everyone')}
            </Button>
          )}
          <Button
            disabled={busy}
            variant="ghost"
            onClick={() => onOpenChange(false)}
          >
            {t('stay_in_call')}
          </Button>
        </div>
      </LocalizedDialogContent>
    </Dialog>
  );
}
