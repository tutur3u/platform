'use client';

import { removeUserFromPlan } from '@tuturuuu/apis/meet/actions';
import type { PlanUser } from '@tuturuuu/types/primitives/MeetTogetherPlan';
import type { User } from '@tuturuuu/types/primitives/User';
import { useTimeBlocking } from '@tuturuuu/ui/hooks/time-blocking-provider';
import { useToast } from '@tuturuuu/ui/hooks/use-toast';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PlanUserRow } from './plan-user-row';

export default function PlanUserFilterAccordion({
  users,
  isCreator = false,
  platformUser,
  planId,
}: {
  users: PlanUser[];
  isCreator?: boolean;
  platformUser?: User | null;
  planId?: string;
}) {
  const t = useTranslations('meet-together-plan-details');
  const { filteredUserIds, setFilteredUserIds } = useTimeBlocking();
  const [hoveredUserId, setHoveredUserId] = useState<string | null>(null);
  const [isHoverFiltering, setIsHoverFiltering] = useState(false);
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);
  const { toast } = useToast();
  const router = useRouter();
  // Track clicked users separately from hover state
  const clickedUsersRef = useRef<string[]>([]);
  const hoverTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (hoverTimeoutRef.current) {
        clearTimeout(hoverTimeoutRef.current);
      }
    };
  }, []);

  const startHoverFilter = useCallback(
    (userId: string) => {
      setFilteredUserIds([userId]);
      setIsHoverFiltering(true);
    },
    [setFilteredUserIds]
  );

  const stopHoverFilter = useCallback(() => {
    // Restore clicked users, or empty array if none clicked
    setFilteredUserIds(clickedUsersRef.current);
    setIsHoverFiltering(false);
  }, [setFilteredUserIds]);

  const clearHoverTimeout = useCallback(() => {
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
  }, []);

  const handleMouseEnter = useCallback(
    (userId: string) => {
      // Disable hover if any users have been clicked
      if (clickedUsersRef.current.length > 0) {
        return;
      }

      setHoveredUserId(userId);
      clearHoverTimeout();

      // Start hover filter after a short delay
      hoverTimeoutRef.current = setTimeout(() => {
        startHoverFilter(userId);
      }, 100);
    },
    [startHoverFilter, clearHoverTimeout]
  );

  const handleMouseLeave = useCallback(() => {
    // Disable hover if any users have been clicked
    if (clickedUsersRef.current.length > 0) {
      return;
    }

    setHoveredUserId(null);
    clearHoverTimeout();

    // Stop hover filter after a short delay
    hoverTimeoutRef.current = setTimeout(() => {
      stopHoverFilter();
    }, 100);
  }, [stopHoverFilter, clearHoverTimeout]);

  const handleClick = useCallback(
    (userId: string) => {
      // Clear any pending hover timeouts
      clearHoverTimeout();

      // Clear hover states immediately
      setHoveredUserId(null);
      setIsHoverFiltering(false);

      // Update clicked users
      const newClickedUsers = clickedUsersRef.current.includes(userId)
        ? clickedUsersRef.current.filter((id) => id !== userId)
        : [...clickedUsersRef.current, userId];

      clickedUsersRef.current = newClickedUsers;
      setFilteredUserIds(newClickedUsers);
    },
    [setFilteredUserIds, clearHoverTimeout]
  );

  const handleDeleteUser = useCallback(
    async (userId: string) => {
      if (!isCreator || !planId || !platformUser) return;

      setDeletingUserId(userId);
      try {
        const result = await removeUserFromPlan(planId, userId);

        if (result.data) {
          // Find the user to get their name for the toast message
          const userToDelete = users.find((user) => user.id === userId);
          const userName = userToDelete?.display_name || 'User';

          toast({
            title: t('user_removed'),
            description: t('user_removed_desc', { name: userName }),
          });
          router.refresh();
        }
      } catch {
        // Silent fail - user will see changes on refresh
      } finally {
        setDeletingUserId(null);
      }
    },
    [isCreator, planId, platformUser, toast, t, users, router]
  );

  const filteredUsers = users.filter((user) => user.id);

  if (filteredUsers.length === 0)
    return (
      <p className="rounded-xl border border-dashed bg-card px-4 py-6 text-center text-muted-foreground text-sm">
        {t('no_users_yet')}
      </p>
    );

  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card">
      {filteredUsers.map((user) => {
        const userId = user.id ?? '';
        return (
          <PlanUserRow
            key={userId}
            user={user}
            selected={!isHoverFiltering && filteredUserIds.includes(userId)}
            previewed={
              hoveredUserId === userId &&
              isHoverFiltering &&
              clickedUsersRef.current.length === 0
            }
            removing={deletingUserId === userId}
            canRemove={Boolean(
              isCreator && platformUser && userId && userId !== platformUser.id
            )}
            onToggle={() => handleClick(userId)}
            onPreview={() => handleMouseEnter(userId)}
            onPreviewEnd={handleMouseLeave}
            onRemove={() => handleDeleteUser(userId)}
          />
        );
      })}
    </ul>
  );
}
