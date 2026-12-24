'use client';

import { useMutation } from '@tanstack/react-query';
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
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import {
  ANNOUNCEMENT_BODY_LIMIT,
  ANNOUNCEMENT_TITLE_LIMIT,
  isDailyLimitError,
  isNoRecipientsError,
  sendParentPortalAnnouncement,
} from './api';

type Message = { requestId: string; title: string; body: string };

/** Writes one message. A failed one stays here to be sent again. */
export function AnnouncementDialog({
  onOpenChange,
  onSent,
  open,
  recipients,
  wsId,
}: {
  onOpenChange: (open: boolean) => void;
  onSent: () => unknown;
  open: boolean;
  recipients: number;
  wsId: string;
}) {
  const t = useTranslations('parent-portal');
  const field = useId();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  // An answer that never arrived may still have been a sent message. The same
  // words keep their ID, so sending again cannot reach families twice.
  const attempt = useRef<Message | null>(null);
  const send = useMutation({
    mutationFn: (message: Message) =>
      sendParentPortalAnnouncement(wsId, message),
    onSuccess: async ({ recipients: count }) => {
      attempt.current = null;
      setTitle('');
      setBody('');
      onOpenChange(false);
      toast.success(t('messages.sent', { count }));
      await onSent();
    },
    onError: (error) => {
      toast.error(
        t(
          isDailyLimitError(error)
            ? 'messages.daily_limit'
            : isNoRecipientsError(error)
              ? 'messages.no_recipients'
              : 'messages.send_failed'
        )
      );
    },
  });
  const message = { title: title.trim(), body: body.trim() };
  const ready = message.title !== '' && message.body !== '';

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!send.isPending) onOpenChange(next);
      }}
      open={open}
    >
      <LocalizedDialogContent>
        <DialogHeader>
          <DialogTitle>{t('messages.new')}</DialogTitle>
          <DialogDescription>{t('messages.compose_hint')}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready || send.isPending) return;
            const last = attempt.current;
            const same =
              last?.title === message.title && last.body === message.body;
            attempt.current = {
              ...message,
              requestId: same ? last.requestId : crypto.randomUUID(),
            };
            send.mutate(attempt.current);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor={`${field}-title`}>{t('messages.title')}</Label>
            <Input
              disabled={send.isPending}
              id={`${field}-title`}
              maxLength={ANNOUNCEMENT_TITLE_LIMIT}
              onChange={(event) => setTitle(event.target.value)}
              value={title}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor={`${field}-body`}>{t('messages.body')}</Label>
            <Textarea
              className="min-h-32"
              disabled={send.isPending}
              id={`${field}-body`}
              maxLength={ANNOUNCEMENT_BODY_LIMIT}
              onChange={(event) => setBody(event.target.value)}
              value={body}
            />
          </div>
          <DialogFooter>
            <Button
              disabled={send.isPending}
              onClick={() => onOpenChange(false)}
              type="button"
              variant="ghost"
            >
              {t('cancel')}
            </Button>
            <Button disabled={!ready || send.isPending} type="submit">
              {t(send.isPending ? 'messages.sending' : 'messages.send', {
                count: recipients,
              })}
            </Button>
          </DialogFooter>
        </form>
      </LocalizedDialogContent>
    </Dialog>
  );
}
