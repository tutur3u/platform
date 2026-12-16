'use client';

import { Loader2 } from '@tuturuuu/icons';
import type {
  MailMailboxMember,
  MailMailboxRole,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { SettingsSectionBlock } from '@tuturuuu/ui/custom/settings-section';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import type { MemberGuard } from './mail-mailbox-member-policy';

export type MemberRowState = {
  editable: boolean;
  /** Invariant that keeps this member from being removed, if any. */
  removalGuard: MemberGuard | null;
  /** Each assignable role with the invariant it would break, if any. */
  roleOptions: { guard: MemberGuard | null; role: MailMailboxRole }[];
};

function memberName(member: MailMailboxMember) {
  return member.fullName || member.email || member.userId;
}

/** One member: identity, role and removal, guarded by mailbox invariants. */
export function MailMemberRow({
  disabled,
  member,
  onRemove,
  onRoleChange,
  roleLabel,
  state,
}: {
  disabled: boolean;
  member: MailMailboxMember;
  onRemove: () => void;
  onRoleChange: (role: MailMailboxRole) => void;
  roleLabel: (role: MailMailboxRole) => string;
  state: MemberRowState;
}) {
  const t = useTranslations('mail.mailbox_members');
  const name = memberName(member);
  const rowGuard =
    state.removalGuard && state.removalGuard !== 'last_member'
      ? state.removalGuard
      : null;
  return (
    <SettingsSectionBlock>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-40">
          <p className="truncate font-medium text-sm">{name}</p>
          {member.fullName ? (
            <p className="truncate text-muted-foreground text-sm">
              {member.email}
            </p>
          ) : null}
        </div>
        {state.editable ? (
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <Select
              disabled={disabled}
              onValueChange={(next) => onRoleChange(next as MailMailboxRole)}
              value={member.role}
            >
              <SelectTrigger
                aria-label={t('role_for', { name })}
                className="min-w-0 flex-1 sm:w-52 sm:flex-none"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {state.roleOptions.map(({ guard, role }) => (
                  <SelectItem disabled={Boolean(guard)} key={role} value={role}>
                    {roleLabel(role)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              aria-label={t('remove_named', { name })}
              disabled={disabled || Boolean(state.removalGuard)}
              onClick={onRemove}
              size="sm"
              variant="ghost"
            >
              {t('remove')}
            </Button>
          </div>
        ) : (
          <span className="text-muted-foreground text-sm">
            {roleLabel(member.role)}
          </span>
        )}
        {state.editable && rowGuard ? (
          <p className="w-full text-muted-foreground text-xs">
            {t(`guard_${rowGuard}`)}
          </p>
        ) : null}
      </div>
    </SettingsSectionBlock>
  );
}

/** Confirms removing one member's access. */
export function MailMemberRemoveDialog({
  address,
  groupMailbox,
  member,
  onConfirm,
  onOpenChange,
  pending,
}: {
  address: string;
  groupMailbox: boolean;
  member: MailMailboxMember | null;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
}) {
  const t = useTranslations('mail.mailbox_members');
  const name = member ? memberName(member) : '';
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!pending) onOpenChange(open);
      }}
      open={Boolean(member)}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('remove_title', { name })}</DialogTitle>
          <DialogDescription>
            {groupMailbox
              ? t('remove_group_description')
              : t('remove_description', { address })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            disabled={pending}
            onClick={() => onOpenChange(false)}
            type="button"
            variant="outline"
          >
            {t('cancel')}
          </Button>
          <Button
            disabled={pending}
            onClick={onConfirm}
            type="button"
            variant="destructive"
          >
            {pending ? <Loader2 className="size-4 animate-spin" /> : null}
            {t('remove')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
