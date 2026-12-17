'use client';

import { ShieldCheck } from '@tuturuuu/icons';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { useInPhoneHeader } from './call-phone-header';
import { MeetingActionHint } from './meeting-action-hint';

/**
 * One shape for every item of the call bar's status cluster: a quiet 36px
 * pill that grows to the 44px touch target on coarse pointers. Status items
 * read as state, so they sit lighter than the round controls beside them.
 */
export const statusPillClass =
  'relative inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-full border border-border bg-card px-2.5 font-medium text-foreground text-xs tabular-nums transition-colors duration-150 pointer-coarse:h-11 pointer-coarse:min-w-11 hover:bg-accent data-[state=open]:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none';

/** Icon size inside a status pill. */
export const statusIconClass = 'size-4 shrink-0';

/**
 * The call bar's leading status cluster: meeting info, connection security,
 * recording, AI and the clocks. Every item renders only while its state is
 * true, so an idle call shows almost nothing here. Recording, Mira and the
 * transcript keep their room; the optional items give theirs up first.
 */
export function CallStatusCluster({
  title,
  children,
}: {
  /** The meeting title, as the page's one heading for screen readers. */
  title: string;
  children: ReactNode;
}) {
  const t = useTranslations('meet.call');
  // The phone header shows the title beside the status; the bar keeps it for
  // screen readers only.
  const phone = useInPhoneHeader();
  return (
    <div
      aria-label={t('bar.status')}
      className={cn(
        'flex min-w-0 items-center gap-1.5 sm:gap-2',
        // In the bar the pinned statuses take their own width first, and
        // only past the controls' room is anything clipped, recording last.
        phone ? 'flex-[1_1_7rem]' : 'flex-auto overflow-x-clip'
      )}
      data-slot="call-status-cluster"
      role="group"
    >
      <h1
        className={
          // On phones the title takes the room the status leaves.
          phone
            ? 'min-w-0 flex-1 basis-0 truncate font-medium text-sm'
            : 'sr-only'
        }
      >
        {title}
      </h1>
      {children}
    </div>
  );
}

/** The items of a status group, looking through `display: contents` wrappers. */
function statusItems(group: HTMLElement) {
  return Array.from(group.children).flatMap((child) =>
    getComputedStyle(child).display === 'contents'
      ? Array.from(child.children)
      : [child]
  ) as HTMLElement[];
}

/**
 * The status items that give up their room first. The group is one row tall
 * and wraps, and in the bar it adds nothing to the row's minimum width. An
 * item that no longer fits, by wrapping to the clipped second row or running
 * past the group's edge, is hidden and inert, so keyboard focus and screen
 * readers skip what nobody can see. Recording, Mira and the transcript notice
 * never go here.
 */
export function CallStatusOptional({ children }: { children: ReactNode }) {
  const phone = useInPhoneHeader();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const group = ref.current;
    if (!group || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const area = group.getBoundingClientRect();
      const rowEnd = area.top + group.clientHeight;
      for (const item of statusItems(group)) {
        const box = item.getBoundingClientRect();
        // Items that are not drawn (display: none) have no box to clip.
        const clipped =
          box.height > 0 &&
          (box.top >= rowEnd - 1 ||
            box.right > area.right + 1 ||
            box.left < area.left - 1);
        item.toggleAttribute('inert', clipped);
        item.toggleAttribute('data-status-clipped', clipped);
      }
    };
    const sizes = new ResizeObserver(update);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(group);
      for (const item of statusItems(group)) sizes.observe(item);
      update();
    };
    const items = new MutationObserver(watch);
    items.observe(group, { childList: true, subtree: true });
    watch();
    return () => {
      items.disconnect();
      sizes.disconnect();
    };
  }, []);
  return (
    <div
      className={cn(
        'flex h-11 min-w-0 flex-wrap content-start items-center gap-1.5 overflow-hidden sm:gap-2 [&_[data-status-clipped]]:invisible',
        phone ? 'flex-initial' : 'w-0 flex-1'
      )}
      data-slot="call-status-optional"
      ref={ref}
    >
      {children}
    </div>
  );
}

/**
 * Connection security, shown only while the call is connected. Meet media
 * and chat travel over encrypted connections (WebRTC DTLS-SRTP and TLS);
 * they are not end-to-end encrypted, and the popover says so plainly.
 */
export function CallSecurityStatus({
  connected,
  className,
}: {
  connected: boolean;
  className?: string;
}) {
  const t = useTranslations('meet.call');
  if (!connected) return null;
  return (
    <Popover>
      <MeetingActionHint label={t('security.label')}>
        <PopoverTrigger asChild>
          <button
            aria-label={t('security.label')}
            className={cn(
              statusPillClass,
              'px-0 text-muted-foreground',
              className
            )}
            data-slot="call-security-status"
            type="button"
          >
            <ShieldCheck aria-hidden="true" className={statusIconClass} />
          </button>
        </PopoverTrigger>
      </MeetingActionHint>
      <PopoverContent
        align="start"
        className="w-[min(20rem,calc(100vw-1.5rem))] space-y-1.5"
        collisionPadding={12}
        side="top"
      >
        <p className="font-medium">{t('security.title')}</p>
        <p className="text-pretty text-muted-foreground">
          {t('security.body')}
        </p>
      </PopoverContent>
    </Popover>
  );
}
