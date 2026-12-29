'use client';

import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { ClassFamily } from './class-api';
import {
  type Filters,
  GROUPS,
  type Group,
  isTicked,
  linkOf,
  type Choice,
  sendable,
  shownItems,
  shownPending,
  statusOf,
  type Ticks,
  tickState,
  waitingCount,
} from './class-model';

const GRID =
  'grid grid-cols-[1rem_minmax(0,1fr)] gap-x-3 gap-y-1 px-4 py-3 md:grid-cols-[1rem_minmax(0,1.6fr)_repeat(4,minmax(0,1fr))]';

/** Stable across siblings and a student's second parent. */
export const familyKey = (family: ClassFamily) =>
  family.linkId ?? family.contactId;

/** Students against reports, marks and invoices, by what is left to do. */
export function ClassView({
  disabled,
  families,
  filters,
  groups,
  onOpen,
  onTick,
  onVerify,
  ticks,
}: {
  disabled: boolean;
  families: ClassFamily[];
  filters: Filters;
  /** The columns staff may see. */
  groups: readonly Group[];
  /** Opens one student's items, or a whole column without a student. */
  onOpen: (group: Group, family?: ClassFamily) => void;
  onTick: (picks: Choice[], on: boolean) => void;
  /** Only for staff who manage parents. */
  onVerify?: (family: ClassFamily) => void;
  ticks: Ticks;
}) {
  const t = useTranslations('parent-portal');
  const ready = families.filter((family) => linkOf(family) === 'ready');
  const waiting = ready.filter(
    (family) =>
      waitingCount(sendable([family], filters), ticks) > 0 ||
      shownPending(family, filters).length > 0
  );
  const done = ready.filter((family) => !waiting.includes(family));
  const unreached = families.filter((family) => linkOf(family) !== 'ready');

  const tick = (picks: Choice[], label: string) => {
    const state = tickState(picks, ticks);
    return (
      <Checkbox
        aria-label={label}
        checked={state}
        className="mt-0.5"
        disabled={disabled || picks.length === 0}
        onCheckedChange={() => onTick(picks, state !== true)}
      />
    );
  };
  const row = (family: ClassFamily) => (
    <li className={`${GRID} items-start`} key={familyKey(family)}>
      {tick(
        sendable([family], filters),
        t('by_class.choose_student', {
          name: family.childName ?? t('unnamed_child'),
        })
      )}
      <Names family={family} />
      {GROUPS.map((group) => (
        <div className="col-start-2 md:col-start-auto" key={group}>
          {groups.includes(group) && (
            <Cell
              family={family}
              filters={filters}
              group={group}
              onOpen={() => onOpen(group, family)}
              ticks={ticks}
            />
          )}
        </div>
      ))}
    </li>
  );

  return (
    <div className="rounded-lg border">
      <div className={`${GRID} items-center text-sm`}>
        {tick(sendable(families, filters), t('by_class.choose_all_students'))}
        <span className="text-muted-foreground text-xs">
          {t('by_class.student')}
        </span>
        <div className="col-start-2 flex flex-wrap gap-x-5 gap-y-2 md:contents">
          {GROUPS.map((group) => (
            <div className="flex items-center gap-2" key={group}>
              {groups.includes(group) && (
                <>
                  {tick(
                    sendable(families, filters, group),
                    t('by_class.choose_column', {
                      group: t(`by_class.group.${group}`),
                    })
                  )}
                  <Button
                    aria-label={t('by_class.open_column', {
                      group: t(`by_class.group.${group}`),
                    })}
                    className="-mx-2"
                    onClick={() => onOpen(group)}
                    size="compact"
                    variant="link"
                  >
                    {t(`by_class.group.${group}`)}
                  </Button>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
      <Section
        title={t('by_class.section_waiting', { count: waiting.length })}
        visible={waiting.length > 0}
      >
        {waiting.map(row)}
      </Section>
      <Section
        title={t('by_class.section_unreached', { count: unreached.length })}
        visible={unreached.length > 0}
      >
        {unreached.map((family) => (
          <li
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 md:pl-11"
            key={familyKey(family)}
          >
            <div className="min-w-0">
              <Names family={family} />
              <p className="text-muted-foreground text-xs">
                {t(`by_class.reason.${linkOf(family) as 'verify'}`)}
              </p>
            </div>
            {onVerify && linkOf(family) === 'verify' && (
              <Button
                disabled={disabled}
                onClick={() => onVerify(family)}
                size="sm"
                variant="outline"
              >
                {t(family.revoked ? 'reverify' : 'verify')}
              </Button>
            )}
          </li>
        ))}
      </Section>
      <Section
        title={t('by_class.section_done', { count: done.length })}
        visible={done.length > 0}
      >
        {done.map(row)}
      </Section>
    </div>
  );
}

function Section({
  children,
  title,
  visible,
}: {
  children: ReactNode;
  title: string;
  visible: boolean;
}) {
  if (!visible) return null;
  return (
    <section>
      <h2 className="border-t bg-muted/50 px-4 py-2 font-medium text-sm">
        {title}
      </h2>
      <ul className="divide-y border-t">{children}</ul>
    </section>
  );
}

export function Names({ family }: { family: ClassFamily }) {
  const t = useTranslations('parent-portal');
  return (
    <div className="min-w-0">
      <p className="wrap-anywhere font-medium">
        {family.childName ?? t('unnamed_child')}
      </p>
      {family.linkId && (
        <p className="wrap-anywhere text-muted-foreground text-xs">
          {t('guardian', { name: family.parentName ?? t('unnamed_guardian') })}
        </p>
      )}
    </div>
  );
}

function Cell({
  family,
  filters,
  group,
  onOpen,
  ticks,
}: {
  family: ClassFamily;
  filters: Filters;
  group: Group;
  onOpen: () => void;
  ticks: Ticks;
}) {
  const t = useTranslations('parent-portal');
  const items = shownItems(family, filters, group);
  const pending = shownPending(family, filters, group).length;
  const picks = sendable([family], filters, group);
  const waiting = waitingCount(picks, ticks);
  const on = picks.filter(({ item }) => isTicked(family, item, ticks)).length;
  const changed = items.filter((item) => statusOf(item) === 'changed').length;
  const label = (
    <span className="text-muted-foreground md:hidden">
      {t(`by_class.group.${group}`)}:{' '}
    </span>
  );
  if (items.length + pending === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        {label}
        {t('by_class.nothing')}
      </p>
    );
  }
  const main =
    waiting > 0
      ? on < waiting
        ? t('by_class.chosen_of', { chosen: on, total: waiting })
        : t('by_class.waiting_count', { count: waiting })
      : pending > 0
        ? t('by_class.pending_count', { count: pending })
        : t(
            items.every((item) => statusOf(item) === 'seen')
              ? 'by_class.status.seen'
              : items.some((item) => item.release_state === 'published')
                ? 'by_class.sent_count'
                : 'by_class.not_sent_count',
            {
              count: items.filter((item) => item.release_state === 'published')
                .length,
            }
          );
  const notes = [
    changed > 0 && t('by_class.changed_count', { count: changed }),
    waiting > 0 &&
      pending > 0 &&
      t('by_class.pending_count', { count: pending }),
  ].filter(Boolean);
  return (
    <button
      aria-label={t('by_class.open_cell', {
        group: t(`by_class.group.${group}`),
        name: family.childName ?? t('unnamed_child'),
        state: [main, ...notes].join(', '),
      })}
      className={`rounded-sm text-left text-sm underline-offset-4 outline-ring hover:underline focus-visible:outline-2 ${waiting > 0 ? 'font-medium' : 'text-muted-foreground'}`}
      onClick={onOpen}
      type="button"
    >
      {label}
      {main}
      {notes.length > 0 && (
        <span className="block font-normal text-muted-foreground text-xs">
          {notes.join(', ')}
        </span>
      )}
    </button>
  );
}
