'use client';

import { Settings2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { UnlistedReason } from '../lib/live-activities-state';

export type GrantPerson = { userId: string; displayName: string };
export type UnlistedPerson = GrantPerson & { reason: UnlistedReason };
export type StartGrant = { all: boolean; userIds: string[] };

/** A search box shows once the list is longer than this. */
const SEARCH_AFTER = 6;

// Each row is a 44 px target; the label fills it, so the whole row toggles.
const grantRow =
  'flex min-h-11 items-center gap-3 rounded-md px-2 hover:bg-accent';
const grantLabel = 'flex min-h-11 min-w-0 flex-1 cursor-pointer items-center';

const UNLISTED_COPY = {
  leads: 'grant_unlisted_leads',
  outside: 'grant_unlisted_outside',
  guest: 'grant_unlisted_guest',
} as const satisfies Record<UnlistedReason, string>;
const UNLISTED_ORDER = ['leads', 'outside', 'guest'] as const;

/** Who is in the call but not offered above, so no one looks for them. */
function UnlistedPeople({ people }: { people: readonly UnlistedPerson[] }) {
  const t = useTranslations('meet.call.activities');
  if (!people.length) return null;
  return (
    <div className="grid max-h-32 gap-1 overflow-y-auto border-t px-2 pt-3 text-muted-foreground text-xs">
      <p className="font-medium">{t('grant_unlisted_title')}</p>
      {UNLISTED_ORDER.map((reason) => {
        const names = people
          .filter((person) => person.reason === reason)
          .map((person) => person.displayName)
          .join(', ');
        return names ? (
          <p key={reason} className="break-words">
            {t(UNLISTED_COPY[reason], { names })}
          </p>
        ) : null;
      })}
    </div>
  );
}

/** The grant after toggling one person; turning All off keeps the picks. */
export function toggleGrantPerson(
  grant: StartGrant,
  userId: string,
  checked: boolean
): StartGrant {
  const userIds = checked
    ? [...new Set([...grant.userIds, userId])]
    : grant.userIds.filter((id) => id !== userId);
  return { all: grant.all, userIds };
}

/**
 * Who besides the host and co-hosts may start one activity for the whole
 * room: All, or chosen signed-in participants. Anyone it cannot list is named
 * below with the reason. Each change replaces the activity's grant at once.
 */
export function ActivityGrantPopover({
  label,
  grant,
  people,
  unlisted,
  onChange,
}: {
  /** The activity's name. */
  label: string;
  grant: StartGrant;
  /** Admitted signed-in participants who do not run activities already. */
  people: readonly GrantPerson[];
  /** Everyone else in the call, and why they are not listed. */
  unlisted: readonly UnlistedPerson[];
  onChange: (next: StartGrant) => Promise<unknown>;
}) {
  const t = useTranslations('meet.call.activities');
  const id = useId();
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const apply = (next: StartGrant) => {
    setPending(true);
    onChange(next)
      .catch(() => toast.error(t('grant_failed', { name: label })))
      .finally(() => setPending(false));
  };
  // The search box shows only for a long list; a short one is never filtered.
  const searchable = people.length > SEARCH_AFTER;
  const needle = searchable ? query.trim().toLocaleLowerCase() : '';
  const shown = needle
    ? people.filter((person) =>
        person.displayName.toLocaleLowerCase().includes(needle)
      )
    : people;
  const title = t('grant_title', { name: label });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8 shrink-0 pointer-coarse:size-11"
          aria-label={title}
          title={title}
        >
          <Settings2 aria-hidden="true" className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        collisionPadding={16}
        className="grid w-72 gap-3"
        aria-labelledby={`${id}-title`}
      >
        <p id={`${id}-title`} className="font-medium text-sm">
          {title}
        </p>
        <div className="grid gap-1" aria-busy={pending}>
          <div className={grantRow}>
            <Checkbox
              id={`${id}-all`}
              checked={grant.all}
              disabled={pending}
              onCheckedChange={(checked) =>
                apply({ all: checked === true, userIds: grant.userIds })
              }
            />
            <Label htmlFor={`${id}-all`} className={grantLabel}>
              {t('grant_all')}
            </Label>
          </div>
          {searchable && (
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('grant_search_placeholder')}
              aria-label={t('grant_search_placeholder')}
            />
          )}
          <ul className="grid max-h-60 gap-1 overflow-y-auto">
            {shown.map((person) => (
              <li key={person.userId}>
                <div className={grantRow}>
                  <Checkbox
                    id={`${id}-${person.userId}`}
                    checked={grant.all || grant.userIds.includes(person.userId)}
                    disabled={pending || grant.all}
                    onCheckedChange={(checked) =>
                      apply(
                        toggleGrantPerson(
                          grant,
                          person.userId,
                          checked === true
                        )
                      )
                    }
                  />
                  <Label
                    htmlFor={`${id}-${person.userId}`}
                    className={grantLabel}
                  >
                    <span className="min-w-0 truncate">
                      {person.displayName}
                    </span>
                  </Label>
                </div>
              </li>
            ))}
          </ul>
          {!people.length && (
            <p className="px-2 text-muted-foreground text-sm">
              {t('grant_nobody')}
            </p>
          )}
        </div>
        <UnlistedPeople people={unlisted} />
      </PopoverContent>
    </Popover>
  );
}
