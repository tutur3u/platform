'use client';

import { User } from '@tuturuuu/icons';
import { cn } from '@tuturuuu/utils/format';
import { getInitials } from '@tuturuuu/utils/name-helper';
import { type ReactNode, type Ref, useRef } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '../avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../dropdown-menu';
import { SkeletonLine } from '../skeleton';
import { AnimatedSlotText } from './animated-slot-text';
import { AccountUnreadBadge, useAccountHubLabel } from './account-hub-ui';
import { useAccountHub, useSidebarFooter } from './sidebar-footer-context';

/** Shared profile trigger and menu frame; adapters supply account services and preferences. */
export function SatelliteUserMenu({
  name,
  email,
  avatarUrl,
  secondaryLabel,
  hideMetadata: hideMetadataProp = false,
  online = false,
  label,
  loading = false,
  disabled = false,
  triggerRef,
  presence,
  onNameClick,
  children,
}: {
  name: string;
  email?: string | null;
  avatarUrl?: string | null;
  secondaryLabel?: string;
  hideMetadata?: boolean;
  online?: boolean;
  label?: string;
  /** The name is on its way: placeholders stand in and the menu works. */
  loading?: boolean;
  /** Nobody can open the menu, e.g. until it is known who is signed in. */
  disabled?: boolean;
  triggerRef?: Ref<HTMLButtonElement>;
  /** Replaces the online dot, e.g. with a live presence indicator. */
  presence?: ReactNode;
  /** Makes the name in the menu header a button, e.g. to open the profile. */
  onNameClick?: () => void;
  children: ReactNode;
}) {
  // In the expanded sidebar footer the name and email return beside the avatar.
  const hideMetadata = hideMetadataProp && !useSidebarFooter().expanded;
  const hub = useAccountHub();
  const buttonLabel = useAccountHubLabel(
    label ?? (hideMetadata ? name : undefined),
    name
  );
  const localTrigger = useRef<HTMLButtonElement | null>(null);
  const namePlaceholder = loading && !name && (
    <>
      <SkeletonLine className="w-full" barClassName="w-24" />
      <SkeletonLine className="w-full" barClassName="w-32" size="xs" />
    </>
  );
  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open) => {
        if (open && hub) hub.anchorRef.current = localTrigger.current;
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          ref={(node) => {
            localTrigger.current = node;
            if (typeof triggerRef === 'function') triggerRef(node);
            else if (triggerRef) triggerRef.current = node;
          }}
          type="button"
          data-slot="account-trigger"
          aria-label={buttonLabel}
          aria-busy={loading || undefined}
          disabled={disabled}
          className={cn(
            'flex h-10 w-full gap-0 rounded-md p-0 text-start transition pointer-coarse:h-11',
            hideMetadata
              ? 'items-center justify-center'
              : 'items-center justify-start hover:bg-foreground/5'
          )}
        >
          <span className="flex h-full w-[var(--sidebar-rail-slot,2.5rem)] shrink-0 items-center justify-center">
            <Avatar className="relative h-8 w-8 cursor-pointer overflow-visible font-semibold">
              <AvatarImage
                src={avatarUrl ?? undefined}
                className="aspect-square overflow-clip rounded-lg object-cover"
              />
              <AvatarFallback className="rounded-lg font-semibold">
                {name ? getInitials(name) : <User className="h-5 w-5" />}
              </AvatarFallback>
              <AccountUnreadBadge />
              {presence ??
                (online && (
                  <div className="pointer-events-none absolute right-0 bottom-0 z-20 size-2.5 rounded-full bg-dynamic-green ring-2 ring-background" />
                ))}
            </Avatar>
          </span>
          {!hideMetadata && (
            <div className="flex w-full min-w-0 flex-col items-start justify-center pr-1">
              {namePlaceholder || (
                <>
                  <div className="line-clamp-1 break-all font-semibold text-sm">
                    {name}
                  </div>
                  <AnimatedSlotText
                    className="text-xs opacity-70"
                    text={secondaryLabel ?? email ?? ''}
                  />
                </>
              )}
            </div>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className="w-56"
        side="right"
        align="end"
        forceMount
        data-account-menu
      >
        <DropdownMenuLabel className="font-normal">
          <div className="flex flex-col">
            {namePlaceholder || (
              <>
                {onNameClick ? (
                  <button
                    type="button"
                    onClick={onNameClick}
                    className="line-clamp-1 w-fit break-all text-start font-medium text-sm hover:underline"
                  >
                    {name}
                  </button>
                ) : (
                  <span className="line-clamp-1 break-all font-medium text-sm">
                    {name}
                  </span>
                )}
                <p className="line-clamp-1 break-all text-xs opacity-70">
                  {email}
                </p>
              </>
            )}
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
