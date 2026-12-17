'use client';
import { useTranslations } from 'next-intl';
import { type ReactNode, type RefObject, useSyncExternalStore } from 'react';
import { CallBarItem } from './call-bar-item';
import { usePhoneCallBar } from './call-phone-header';
import { useCallShortLinks } from './call-short-link-context';
import { useShowsShortLinkRow } from './call-short-link-menu-item';

/** Where one part of the room controls renders; see `CallHeaderActions`. */
export type CallHeaderSlot = 'status' | 'bar' | 'device' | 'menu';

/** The call bar's More button, which takes focus when a closed dialog's opener is gone. */
const barMoreTrigger: RefObject<HTMLElement | null> = {
  get current() {
    if (typeof document === 'undefined') return null;
    return document.querySelector<HTMLElement>('[data-call-more-trigger]');
  },
};

const WIDE_BAR_QUERY = '(min-width: 1280px)';
const subscribeWideBar = (onChange: () => void) => {
  const query = window.matchMedia?.(WIDE_BAR_QUERY);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
};
const readWideBar = () => window.matchMedia?.(WIDE_BAR_QUERY).matches ?? false;

/**
 * True from `xl` up, where the call bar has room for Attendance, Audio and
 * Invite; below it they move into More. One query decides both places, so
 * each control mounts exactly once.
 */
export function useWideCallBar() {
  return useSyncExternalStore(subscribeWideBar, readWideBar, () => true);
}

/**
 * A More row that holds a room control below `xl`: the control itself, then
 * its name. The whole row is the target: a press on the name opens the
 * control. Presses inside the control's own popover reach this handler
 * through the React tree and must not toggle it again.
 */
function RoomMenuRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      className="col-span-full flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-1 not-has-[button]:hidden hover:bg-accent [&_button]:shrink-0"
      data-slot="call-room-menu-row"
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (!event.currentTarget.contains(target)) return;
        if (target.closest('button')) return;
        event.currentTarget.querySelector('button')?.click();
      }}
    >
      {children}
      <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
    </div>
  );
}

/**
 * The room controls, split across the call bar. `status` holds the transcript notice for the status cluster, plus the
 * dialogs that must stay mounted (settings and the private assistant). `bar`
 * holds the Mira control at every width, and Attendance, Audio and Invite
 * from `xl` up. Below `xl`, `device` puts Audio beside the camera (the phone
 * bar's speaker control) and `menu` holds Attendance and Invite as More rows.
 * Each slot renders in one place, so nothing mounts twice.
 */
export function CallHeaderActions({
  slot,
  notice,
  mira,
  roomMira,
  audio,
  attendance,
  settings,
  share,
}: {
  slot: CallHeaderSlot;
  notice: ReactNode;
  /** The private assistant's dialog; it has no trigger of its own here. */
  mira?: ReactNode;
  /** The room Mira control, which consent prompts open from. */
  roomMira?: ReactNode;
  /** Playback volume and audio protection, in one button. */
  audio?: ReactNode;
  /** Attendance, for hosts and co-hosts who keep it. */
  attendance?: ReactNode;
  /**
   * The settings dialog, given the control that takes focus when the one that
   * opened it is gone. It stays mounted, so links elsewhere in the call open
   * it while More is closed.
   */
  settings: (fallback: RefObject<HTMLElement | null>) => ReactNode;
  share: ReactNode;
}) {
  const t = useTranslations('meet.call');
  // The phone layout keeps its own places for these at every width, so a
  // wide window with large text still puts Audio in the phone row.
  const phone = usePhoneCallBar();
  const wide = useWideCallBar() && !phone;
  // With call short links, Share's dialog opens from its context: More's
  // short link row opens it, so below `xl` the dialog stays mounted hidden.
  // Where that row is not shown, Invite keeps a row of its own.
  const shortLinks = useCallShortLinks();
  const shortLinkRow = useShowsShortLinkRow() && !!shortLinks;
  if (slot === 'status')
    return (
      <>
        {settings(barMoreTrigger)}
        {mira}
        {notice}
      </>
    );
  if (slot === 'device')
    return !wide && audio ? (
      <CallBarItem label={t('bar.audio')}>{audio}</CallBarItem>
    ) : null;
  const rooms = [
    { key: 'attendance', label: t('bar.attendance'), node: attendance },
    { key: 'audio', label: t('bar.audio'), node: audio },
    { key: 'share', label: t('bar.invite'), node: share },
  ].filter((item) => !!item.node);
  if (slot === 'menu') {
    if (wide) return null;
    return rooms
      .filter(
        (item) =>
          item.key !== 'audio' && !(item.key === 'share' && shortLinkRow)
      )
      .map((item) => (
        <RoomMenuRow key={item.key} label={item.label}>
          {item.node}
        </RoomMenuRow>
      ));
  }
  return (
    <>
      {roomMira && <CallBarItem label={t('bar.mira')}>{roomMira}</CallBarItem>}
      {wide
        ? rooms.map((item) => (
            <CallBarItem key={item.key} label={item.label}>
              {item.node}
            </CallBarItem>
          ))
        : shortLinkRow && share && <div className="hidden">{share}</div>}
    </>
  );
}
