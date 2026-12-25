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

/**
 * Writes one message, then shows it as families will see it before it goes to
 * all of them. A failed one stays here to be sent again.
 */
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
  const [confirming, setConfirming] = useState(false);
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
      setConfirming(false);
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
  const close = () => {
    setConfirming(false);
    onOpenChange(false);
  };

  return (
    <Dialog
      onOpenChange={(next) => {
        if (send.isPending) return;
        if (next) onOpenChange(next);
        else close();
      }}
      open={open}
    >
      <LocalizedDialogContent>
        <DialogHeader>
          <DialogTitle>
            {confirming
              ? t('messages.confirm', { count: recipients })
              : t('messages.new')}
          </DialogTitle>
          <DialogDescription>
            {t(confirming ? 'messages.confirm_hint' : 'messages.compose_hint')}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready || send.isPending) return;
            // Enter in the title only opens the check below.
            if (!confirming) {
              setConfirming(true);
              return;
            }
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
          {confirming ? (
            <MessagePreview {...message} />
          ) : (
            <>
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
            </>
          )}
          <DialogFooter>
            {/* Its own keys: a second press on the same spot must not send. */}
            <Button
              autoFocus={confirming}
              disabled={send.isPending}
              key={confirming ? 'back' : 'cancel'}
              onClick={confirming ? () => setConfirming(false) : close}
              type="button"
              variant="ghost"
            >
              {t(confirming ? 'messages.back' : 'cancel')}
            </Button>
            <Button
              disabled={!ready || send.isPending}
              key={confirming ? 'send' : 'review'}
              type="submit"
            >
              {t(
                send.isPending
                  ? 'messages.sending'
                  : confirming
                    ? 'messages.send'
                    : 'messages.review'
              )}
            </Button>
          </DialogFooter>
        </form>
      </LocalizedDialogContent>
    </Dialog>
  );
}

/** The message as it first appears in the parent app, which cuts long text. */
function MessagePreview({ body, title }: { body: string; title: string }) {
  const t = useTranslations('parent-portal');
  return (
    <div className="space-y-1 rounded-md border p-3 text-sm">
      <p className="wrap-anywhere font-medium">{title}</p>
      <p className="text-muted-foreground">{t('messages.from_center')}</p>
      <p className="wrap-anywhere line-clamp-3 whitespace-pre-wrap">{body}</p>
    </div>
  );
}
