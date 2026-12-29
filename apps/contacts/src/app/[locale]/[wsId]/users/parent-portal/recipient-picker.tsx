'use client';

import { ChevronDown, ChevronRight } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Input } from '@tuturuuu/ui/input';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { MessagePeople } from './message-api';
import {
  type Audience,
  choose,
  covered,
  groupPeople,
  parentsOf,
  type Target,
} from './message-model';

/** Everyone, whole classes and single parents in one list of ticks. */
export function RecipientPicker({
  audience,
  directory,
  disabled,
  onChange,
}: {
  audience: Audience;
  directory: MessagePeople;
  disabled: boolean;
  onChange: (audience: Audience) => void;
}) {
  const t = useTranslations('parent-portal');
  const [search, setSearch] = useState('');
  // The first class starts open unless the message is for certain classes.
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        audience.classIds.length > 0
          ? audience.classIds.slice(0, 1)
          : directory.classes.slice(0, 1).map(({ id }) => id)
      )
  );
  const received = new Map(
    directory.received.map(({ parentId, read }) => [parentId, read])
  );
  const chosen = covered(audience, directory);
  const searching = search.trim() !== '';
  const groups = groupPeople(directory, search);

  const tick = (target: Target, name: string) => {
    const parents = [...parentsOf(directory, target)];
    const free = parents.filter((id) => !received.has(id));
    const on = free.filter((id) => chosen.has(id)).length;
    const all = on === free.length;
    return (
      <Checkbox
        aria-label={name}
        checked={
          parents.length === 0 ? false : all ? true : on > 0 && 'indeterminate'
        }
        disabled={disabled || free.length === 0}
        onCheckedChange={() =>
          onChange(choose(audience, directory, target, !all))
        }
      />
    );
  };
  const size = (target: Target) => (
    <span className="text-muted-foreground text-sm tabular-nums">
      {t('messages.parents', { count: parentsOf(directory, target).size })}
    </span>
  );

  return (
    <div className="space-y-2">
      <Input
        aria-label={t('messages.find_people')}
        maxLength={100}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('messages.find_people')}
        type="search"
        value={search}
      />
      <div className="max-h-96 divide-y overflow-y-auto rounded-lg border">
        {!searching && (
          <div className="flex items-center gap-3 px-3 py-2.5">
            {tick('everyone', t('messages.everyone'))}
            <span className="flex-1 font-medium text-sm">
              {t('messages.everyone')}
            </span>
            {size('everyone')}
          </div>
        )}
        {groups.map((group) => {
          const name = group.name ?? t('by_class.no_class');
          const target = { classId: group.id };
          const shown = searching || open.has(group.id);
          return (
            <div key={group.id}>
              <div className="flex items-center gap-3 px-3 py-2">
                {/* A search for a person must not tick the whole class. */}
                {group.whole && tick(target, name)}
                <span className="wrap-anywhere min-w-0 flex-1 font-medium text-sm">
                  {name}
                </span>
                {group.whole && size(target)}
                {!searching && (
                  <Button
                    aria-expanded={shown}
                    aria-label={t('messages.show_class', { name })}
                    onClick={() => {
                      const next = new Set(open);
                      if (!next.delete(group.id)) next.add(group.id);
                      setOpen(next);
                    }}
                    size="icon"
                    type="button"
                    variant="ghost"
                  >
                    {shown ? <ChevronDown /> : <ChevronRight />}
                  </Button>
                )}
              </div>
              {shown && (
                <ul className="pb-2">
                  {group.people.map((person) => {
                    const parent = person.parentName ?? t('unnamed_guardian');
                    const child = person.childName ?? t('unnamed_child');
                    const read = received.get(person.parentId);
                    return (
                      <li
                        className="flex items-center gap-3 py-1.5 pr-3 pl-10"
                        key={`${person.parentId}:${child}:${person.classIds.join()}`}
                      >
                        {person.ready ? (
                          tick(
                            { parentId: person.parentId },
                            t('messages.parent_of', { child, parent })
                          )
                        ) : (
                          <Checkbox
                            aria-label={t('messages.parent_of', {
                              child,
                              parent,
                            })}
                            checked={false}
                            disabled
                          />
                        )}
                        <span className="min-w-0 flex-1 text-sm">
                          <span className="wrap-anywhere block">{parent}</span>
                          <span className="wrap-anywhere block text-muted-foreground text-xs">
                            {child}
                          </span>
                        </span>
                        {(read !== undefined || !person.ready) && (
                          <span className="text-muted-foreground text-xs">
                            {t(
                              read === undefined
                                ? 'messages.not_verified'
                                : read
                                  ? 'messages.has_read'
                                  : 'messages.not_read'
                            )}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
        {groups.length === 0 && (
          <p className="p-6 text-center text-muted-foreground text-sm">
            {t(searching ? 'messages.nobody_found' : 'messages.no_people')}
          </p>
        )}
      </div>
    </div>
  );
}
