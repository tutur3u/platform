'use client';

import type { MeetRoomSettings } from '@tuturuuu/realtime/meet';
import { LocalizedDialogContent } from '@tuturuuu/ui/custom/localized-dialog-content';
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { useTranslations } from 'next-intl';
import { QRCodeSVG } from 'qrcode.react';
import { buildJoinUrl } from '../lib/room-code';
import { useCallShortJoinLink } from './call-short-link-context';
import { JoinQrPinForm, type JoinQrPatch } from './join-qr-pin-menu';

/** Scanners read dark modules on a light ground, so it stays black on white. */
export function JoinQrCode({
  url,
  size,
  fluid = false,
}: {
  url: string;
  size: number;
  /** Fills its container's width instead of a fixed size. */
  fluid?: boolean;
}) {
  const t = useTranslations('meet.call');
  return (
    <div className="rounded-lg bg-white p-1.5 text-black">
      <QRCodeSVG
        value={url}
        size={size}
        level="M"
        marginSize={1}
        title={t('share.qr')}
        className={fluid ? 'block h-auto w-full' : undefined}
      />
    </div>
  );
}

/** The join link as people type it: no scheme, no trailing slash. */
export function shortJoinLink(url: string) {
  return url.replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

/**
 * The room's join QR, opened from More by anyone in the call. It encodes the
 * same link the Share dialog gives guests. Hosts and co-hosts can also pin it
 * to everyone's stage from here; otherwise nothing sits over the stage.
 */
export function JoinQrDialog({
  open,
  onOpenChange,
  meetingId,
  settings,
  onSettings,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meetingId: string;
  settings: MeetRoomSettings;
  /** Present for hosts and co-hosts in a room that keeps the pinned QR. */
  onSettings?: (patch: JoinQrPatch) => void;
}) {
  const t = useTranslations('meet.call.join_qr');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <LocalizedDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        {open && <JoinQrFigure meetingId={meetingId} />}
        {open && onSettings && (
          <section className="grid gap-3 border-t pt-4">
            <h3 className="font-semibold text-sm">{t('pin_title')}</h3>
            <JoinQrPinForm
              settings={settings}
              onChange={onSettings}
              onDone={() => onOpenChange(false)}
            />
          </section>
        )}
      </LocalizedDialogContent>
    </Dialog>
  );
}

function JoinQrFigure({ meetingId }: { meetingId: string }) {
  const shortLink = useCallShortJoinLink();
  const url = shortLink?.url ?? buildJoinUrl(window.location.origin, meetingId);
  return (
    <figure className="grid min-w-0 justify-items-center gap-2">
      <JoinQrCode url={url} size={224} />
      <figcaption className="max-w-full break-all text-center font-mono text-muted-foreground text-xs">
        {shortJoinLink(url)}
      </figcaption>
    </figure>
  );
}
