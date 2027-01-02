'use client';

import {
  Ban,
  CircleCheck,
  Clock,
  Ellipsis,
  type LucideIcon,
  Mail,
  TriangleAlert,
  UserX,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type {
  ParentStatus,
  StudentAccounts,
  StudentParent,
} from './accounts-api';

export type AccountAction =
  | 'invite'
  | 'rename'
  | 'verify'
  | 'stop'
  | 'cancel'
  | 'disconnect'
  | 'remove';
/** What staff picked; without a parent, a new one is invited. */
export type AccountRequest = {
  type: AccountAction;
  student: StudentAccounts;
  parent?: StudentParent;
};

const STATUS: Record<ParentStatus, [icon: LucideIcon, color: string]> = {
  invited: [Mail, 'text-info'],
  expired: [Clock, 'text-warning'],
  cancelled: [Ban, 'text-warning'],
  to_verify: [TriangleAlert, 'text-warning'],
  verified: [CircleCheck, 'text-success'],
  stopped: [Ban, 'text-muted-foreground'],
  unavailable: [TriangleAlert, 'text-warning'],
  account_deleted: [UserX, 'text-destructive'],
};

/** The step that moves this parent forward, if staff can take one. */
export function nextStep({ linkActive, status }: StudentParent) {
  if (status === 'to_verify') return 'verify';
  if (status === 'stopped' && linkActive) return 'reverify';
  if (status === 'invited') return 'resend';
  return linkActive ? null : 'invite_again';
}

/** Everything else staff can do with this parent. */
export function otherSteps(parent: StudentParent): AccountAction[] {
  if (parent.status === 'invited') return ['cancel', 'remove'];
  if (parent.verificationId && parent.linkActive) return ['stop'];
  // Turns down whoever accepted, or ends a stopped connection for good.
  return [parent.linkActive ? 'disconnect' : 'remove'];
}

/** An account that is gone has no record to keep a new name on. */
export const canRename = ({ guardianId, status }: StudentParent) =>
  guardianId !== null || status !== 'account_deleted';

const DAY = 24 * 60 * 60 * 1000;
export const daysLeft = (expiresAt: string, now = Date.now()) =>
  Math.max(1, Math.ceil((Date.parse(expiresAt) - now) / DAY));

export const ACCOUNT_GRID =
  'grid gap-x-4 gap-y-3 px-4 py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]';
export const PARENT_GRID =
  'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_12rem]';

export function AccountRow({
  onAsk,
  student,
}: {
  onAsk: (request: AccountRequest) => void;
  student: StudentAccounts;
}) {
  const t = useTranslations('parent-portal');
  const name = student.name ?? t('unnamed_child');
  return (
    <li className={ACCOUNT_GRID}>
      <div className="min-w-0">
        <p className="wrap-anywhere font-medium">{name}</p>
        <p className="wrap-anywhere text-muted-foreground text-xs">
          {student.classes.join(', ') || t('by_class.no_class')}
        </p>
      </div>
      {student.parents.length > 0 ? (
        <ul className="min-w-0 space-y-3">
          {student.parents.map((parent) => (
            <Parent
              key={parent.guardianId ?? parent.linkId}
              onAsk={onAsk}
              parent={parent}
              student={student}
            />
          ))}
        </ul>
      ) : (
        <div className={PARENT_GRID}>
          <span className="text-muted-foreground text-sm md:col-span-2">
            {t('accounts.no_parent')}
          </span>
          <Button
            aria-label={t('accounts.invite_for', { child: name })}
            className="justify-self-end"
            onClick={() => onAsk({ type: 'invite', student })}
            size="sm"
            variant="outline"
          >
            {t('accounts.invite')}
          </Button>
        </div>
      )}
    </li>
  );
}

function Parent({
  onAsk,
  parent,
  student,
}: {
  onAsk: (request: AccountRequest) => void;
  parent: StudentParent;
  student: StudentAccounts;
}) {
  const t = useTranslations('parent-portal');
  const [Icon, color] = STATUS[parent.status];
  const name = parent.name ?? parent.email ?? t('unnamed_guardian');
  const next = nextStep(parent);
  return (
    <li className={PARENT_GRID}>
      <p className="wrap-anywhere flex min-w-0 flex-wrap items-baseline gap-x-2 text-sm">
        <span>{name}</span>
        {parent.email && parent.email !== name && (
          <span className="text-muted-foreground text-xs">{parent.email}</span>
        )}
      </p>
      <p
        className={`col-start-1 flex items-start gap-1.5 text-sm md:col-start-auto ${color}`}
      >
        <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>
          {parent.status === 'invited' && parent.expiresAt
            ? t('accounts.invited_days', { days: daysLeft(parent.expiresAt) })
            : t(`accounts.status.${parent.status}`)}
        </span>
      </p>
      <div className="col-start-2 row-span-2 row-start-1 flex items-center justify-end gap-1 md:col-start-auto md:row-span-1 md:row-start-auto">
        {next && (
          <Button
            aria-label={t('accounts.for_parent', {
              action: t(`accounts.next.${next}`),
              parent: name,
            })}
            onClick={() =>
              onAsk({
                type:
                  next === 'verify' || next === 'reverify'
                    ? 'verify'
                    : 'invite',
                parent,
                student,
              })
            }
            size="sm"
            variant={next === 'verify' ? 'default' : 'outline'}
          >
            {t(`accounts.next.${next}`)}
          </Button>
        )}
        <ParentMenu
          compact={next !== null}
          name={name}
          onAsk={onAsk}
          parent={parent}
          student={student}
        />
      </div>
    </li>
  );
}

function ParentMenu({
  compact,
  name,
  onAsk,
  parent,
  student,
}: {
  compact: boolean;
  name: string;
  onAsk: (request: AccountRequest) => void;
  parent: StudentParent;
  student: StudentAccounts;
}) {
  const t = useTranslations('parent-portal');
  // Shared menu items leave the menu open, which would lock the page behind
  // the dialog they lead to.
  const [open, setOpen] = useState(false);
  const pick = (request: AccountRequest) => {
    setOpen(false);
    onAsk(request);
  };
  return (
    <DropdownMenu onOpenChange={setOpen} open={open}>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={t('accounts.for_parent', {
            action: t('accounts.manage'),
            parent: name,
          })}
          className={compact ? 'size-8' : undefined}
          size={compact ? 'icon' : 'sm'}
          variant={compact ? 'ghost' : 'outline'}
        >
          {compact ? <Ellipsis /> : t('accounts.manage')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {canRename(parent) && (
          <DropdownMenuItem
            onSelect={() => pick({ type: 'rename', parent, student })}
          >
            {t('accounts.action.rename')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => pick({ type: 'invite', student })}>
          {t('accounts.invite_another')}
        </DropdownMenuItem>
        {otherSteps(parent).map((type) => (
          <DropdownMenuItem
            key={type}
            onSelect={() => pick({ type, parent, student })}
            variant="destructive"
          >
            {t(`accounts.action.${type}`)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
