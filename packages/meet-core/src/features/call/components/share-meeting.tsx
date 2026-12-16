'use client';

import { ClipboardCopy, Copy, Mail, Share2 } from '@tuturuuu/icons';
import { MEETING_APP } from '@tuturuuu/meet-core/runtime';
import { Button } from '@tuturuuu/ui/button';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { QRCodeSVG } from 'qrcode.react';
import { useId, useRef, useState } from 'react';
import { buildJoinUrl, encodeRoomCode } from '../lib/room-code';
import { useCallShortLinks } from './call-short-link-context';
import { CallShortLinkFields } from './call-short-link-fields';
import { MeetMailShare } from './meet-mail-share';
import { MeetingActionHint } from './meeting-action-hint';
import { topBarButtonClass, topBarIconClass } from './top-bar-button';

type MailContext = {
  workspaceId: string;
  actorId: string;
  canReadWorkspace: boolean;
  canManage: boolean;
};

/** Only Meet hosts who can read the workspace directory send invites by mail. */
export function canMailInvite(mail?: MailContext): mail is MailContext {
  return MEETING_APP === 'meet' && !!mail?.canReadWorkspace && mail.canManage;
}

async function copy(text: string, done: string, failed: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error(failed);
  }
}

function CopyField({
  label,
  value,
  action,
  onCopy,
  mono = false,
}: {
  label: string;
  value: string;
  action: { label: string; primary?: boolean };
  onCopy: () => void;
  mono?: boolean;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label className="text-muted-foreground text-xs" htmlFor={id}>
        {label}
      </Label>
      <div className="flex min-w-0 gap-2">
        <Input
          id={id}
          readOnly
          value={value}
          placeholder={label}
          className={cn('min-w-0', mono && 'font-mono tracking-wider')}
          onFocus={(event) => event.currentTarget.select()}
        />
        <Button
          type="button"
          variant={action.primary ? 'default' : 'outline'}
          size={action.primary ? 'default' : 'icon'}
          className="shrink-0"
          aria-label={action.label}
          onClick={onCopy}
        >
          <Copy className="size-4" />
          {action.primary && (
            <span className="max-sm:sr-only">{action.label}</span>
          )}
        </Button>
      </div>
    </div>
  );
}

function ShareMeetingBody({
  meetingId,
  meetingName,
  onMail,
}: {
  meetingId: string;
  meetingName: string;
  onMail?: () => void;
}) {
  const t = useTranslations('meet.call');
  const url = buildJoinUrl(window.location.origin, meetingId);
  const shortLinks = useCallShortLinks();
  const joinUrl = shortLinks?.current?.url ?? url;
  const code = encodeRoomCode(meetingId);
  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid min-w-0 gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div className="grid min-w-0 content-start gap-3">
          <CopyField
            label={t('share.link')}
            value={url}
            action={{ label: t('share.copy_link'), primary: true }}
            onCopy={() =>
              void copy(url, t('share.link_copied'), t('share.copy_failed'))
            }
          />
          <CopyField
            label={t('meeting_code')}
            value={code}
            mono
            action={{ label: t('share.copy_code') }}
            onCopy={() =>
              void copy(code, t('share.code_copied'), t('share.copy_failed'))
            }
          />
        </div>
        {/* Scanners read dark modules on a light ground most reliably, so the
            code keeps black on white in both themes. */}
        <figure className="mx-auto grid justify-items-center gap-1 sm:mx-0">
          <div className="rounded-lg bg-white p-1.5 text-black">
            <QRCodeSVG
              value={joinUrl}
              size={112}
              level="M"
              marginSize={1}
              title={t('share.qr')}
            />
          </div>
          <figcaption className="text-muted-foreground text-xs">
            {t('share.qr')}
          </figcaption>
        </figure>
      </div>
      {shortLinks && <CallShortLinkFields shortLinks={shortLinks} />}
      <div className="flex min-w-0 flex-wrap gap-2 border-t pt-4">
        <Button
          type="button"
          variant="outline"
          className="min-w-0 flex-1"
          onClick={() =>
            void copy(
              `${meetingName}\n${joinUrl}\n${t('meeting_code')}: ${code}`,
              t('invite_copied'),
              t('connection_copy_failed')
            )
          }
        >
          <ClipboardCopy aria-hidden className="size-4" />
          <span className="truncate">{t('share.copy_invite')}</span>
        </Button>
        {onMail && (
          <Button
            type="button"
            variant="outline"
            className="min-w-0 flex-1"
            onClick={onMail}
          >
            <Mail aria-hidden className="size-4" />
            <span className="truncate">{t('share.email')}</span>
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * The top bar's one Share entry. It opens the meeting link, code and QR code
 * with copy actions, the full invite text and, for Meet hosts who can read the
 * workspace directory, the mail handoff.
 */
export function ShareMeetingButton({
  meetingId,
  meetingName,
  mail,
}: {
  meetingId: string;
  meetingName: string;
  mail?: MailContext;
}) {
  const t = useTranslations('meet.call');
  const [localOpen, setLocalOpen] = useState(false);
  const shortLinks = useCallShortLinks();
  const open = shortLinks?.shareOpen ?? localOpen;
  const setOpen = shortLinks?.setShareOpen ?? setLocalOpen;
  const [mailOpen, setMailOpen] = useState(false);
  const mailAllowed = canMailInvite(mail);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <MeetingActionHint label={t('share.button')}>
          <DialogTrigger asChild>
            <button
              ref={trigger}
              aria-label={t('share.button')}
              className={topBarButtonClass}
              data-slot="share-meeting-trigger"
              type="button"
            >
              <Share2 aria-hidden="true" className={topBarIconClass} />
            </button>
          </DialogTrigger>
        </MeetingActionHint>
        <LocalizedDialogContent
          className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg [&>*]:min-w-0"
          onCloseAutoFocus={(event) => {
            // On narrow phones the trigger is hidden (Share lives in the
            // header More), so focus goes to that More button instead.
            if (trigger.current?.getClientRects().length) return;
            const more = document.querySelector<HTMLElement>(
              '[data-slot="header-more-trigger"]'
            );
            if (!more) return;
            event.preventDefault();
            more.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('share.title')}</DialogTitle>
            <DialogDescription className="sr-only">
              {meetingName}
            </DialogDescription>
          </DialogHeader>
          {open && (
            <ShareMeetingBody
              meetingId={meetingId}
              meetingName={meetingName}
              onMail={
                mailAllowed
                  ? () => {
                      setOpen(false);
                      setMailOpen(true);
                    }
                  : undefined
              }
            />
          )}
        </LocalizedDialogContent>
      </Dialog>
      {mailAllowed && mailOpen && (
        <MeetMailShare
          key={`${meetingId}:${mail.actorId}:${mail.workspaceId}`}
          open={mailOpen}
          onOpenChange={setMailOpen}
          meetingId={meetingId}
          title={meetingName}
          {...mail}
        />
      )}
    </>
  );
}
