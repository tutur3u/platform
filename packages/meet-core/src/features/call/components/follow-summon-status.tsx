'use client';
import { Navigation } from '@tuturuuu/icons';
import { Avatar, AvatarFallback, AvatarImage } from '@tuturuuu/ui/avatar';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type {
  FollowGroup,
  NavigationPerson,
  RoomNavigation,
} from '../hooks/use-room-navigation';
import { personInitials } from '../lib/person-initials';

const SHOWN = 5;

function Faces({ people }: { people: readonly NavigationPerson[] }) {
  return (
    <span className="flex -space-x-2">
      {people.slice(0, SHOWN).map((person) => (
        <Avatar key={person.userId} className="size-6 ring-2 ring-background">
          {person.avatarUrl && <AvatarImage src={person.avatarUrl} alt="" />}
          <AvatarFallback className="font-semibold text-[10px]">
            {personInitials(person.displayName)}
          </AvatarFallback>
        </Avatar>
      ))}
    </span>
  );
}

/** Who follows whom across the room; everyone in the call sees the same. */
export function FollowGroups({ groups }: { groups: readonly FollowGroup[] }) {
  const t = useTranslations('meet.call.follow');
  if (!groups.length) return null;
  return (
    <ul className="grid gap-1" aria-label={t('room_state')}>
      {groups.map(({ leader, followers }) => (
        <li
          key={leader.userId}
          className="flex min-h-10 items-center gap-2 rounded-xl px-2.5 text-sm"
        >
          <Navigation aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {t('group', {
              name: leader.displayName,
              count: followers.length,
            })}
          </span>
          <Faces people={followers} />
        </li>
      ))}
    </ul>
  );
}

/**
 * This person's own follow state at the top of the panel: following someone
 * (with the way back to their own view), led by a presenter they are not
 * following (with the way to follow), or presenting to others.
 */
export function FollowSelfState({ nav }: { nav: RoomNavigation }) {
  const t = useTranslations('meet.call.follow');
  const row =
    'flex items-center gap-3 rounded-xl border bg-muted/40 p-3 text-sm';
  if (nav.leading)
    return (
      <div className={row}>
        <Navigation aria-hidden="true" className="size-5 shrink-0" />
        <p className="min-w-0 flex-1 font-medium">
          {t('presenting', { count: nav.followers.length })}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="rounded-full"
          onClick={nav.stopLeading}
        >
          {t('stop_presenting')}
        </Button>
      </div>
    );
  if (nav.following)
    return (
      <div className={row}>
        <Navigation aria-hidden="true" className="size-5 shrink-0" />
        <p className="min-w-0 flex-1 font-medium">
          {t('following', { name: nav.following.name })}
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="rounded-full"
          onClick={nav.stopFollowing}
        >
          {t('return')}
        </Button>
      </div>
    );
  if (nav.presenter)
    return (
      <div className={row}>
        <Navigation aria-hidden="true" className="size-5 shrink-0" />
        <p className="min-w-0 flex-1 font-medium">
          {t('presenter', { name: nav.presenter.name })}
        </p>
        <Button
          type="button"
          size="sm"
          className="rounded-full"
          onClick={nav.follow}
        >
          {t('accept')}
        </Button>
      </div>
    );
  return null;
}
