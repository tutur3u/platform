'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Info, Loader2, TriangleAlert } from '@tuturuuu/icons';
import {
  type MailMailbox,
  type MailMailboxMember,
  type MailMailboxRole,
  removeMailMailboxMember,
  upsertMailMailboxMember,
} from '@tuturuuu/internal-api';
import { Button } from '@tuturuuu/ui/button';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import {
  SettingsSection,
  SettingsSectionFooter,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  assignableRoles,
  canEditMember,
  canManageMembers,
  canSearchCandidates,
  defaultMemberRole,
  memberErrorCode,
  removalGuard,
  roleChangeGuard,
  usesSharedRoleLabels,
} from './mail-mailbox-member-policy';
import { MailMemberPicker, type MailMemberTarget } from './mail-member-picker';
import { MailMemberRemoveDialog, MailMemberRow } from './mail-member-row';
import { MailSharedMailboxDangerZone } from './mail-shared-mailbox-danger-zone';

export type MailMemberSettingsMailbox = Pick<
  MailMailbox,
  'address' | 'displayName' | 'groupPolicy' | 'id' | 'role' | 'type'
>;

type MemberChange =
  | { kind: 'add'; role: MailMailboxRole; target: MailMemberTarget }
  | { kind: 'role'; role: MailMailboxRole; userId: string }
  | { kind: 'remove'; userId: string };

export function MailMemberSettings({
  mailbox,
  members,
  onDeleted,
  workspaceId,
}: {
  mailbox: MailMemberSettingsMailbox;
  members: MailMailboxMember[];
  onDeleted?: () => void;
  workspaceId: string;
}) {
  const t = useTranslations('mail');
  const tm = useTranslations('mail.mailbox_members');
  const client = useQueryClient();
  const canManage = canManageMembers(mailbox);
  const canSearch = canSearchCandidates(mailbox);
  const roles = assignableRoles(mailbox);
  const sharedLabels = usesSharedRoleLabels(mailbox);
  const [target, setTarget] = useState<MailMemberTarget | null>(null);
  const [role, setRole] = useState<MailMailboxRole>(() =>
    defaultMemberRole(mailbox)
  );
  const [removing, setRemoving] = useState<MailMailboxMember | null>(null);
  const roleLabel = (value: MailMailboxRole) =>
    sharedLabels ? tm(`role_${value}`) : t(`group_role_${value}`);
  const save = useMutation({
    mutationFn: async (change: MemberChange) => {
      if (change.kind === 'remove')
        await removeMailMailboxMember(workspaceId, mailbox.id, change.userId);
      else if (change.kind === 'add')
        await upsertMailMailboxMember(
          workspaceId,
          mailbox.id,
          change.target.userId
            ? { role: change.role, userId: change.target.userId }
            : { email: change.target.email, role: change.role }
        );
      else
        await upsertMailMailboxMember(workspaceId, mailbox.id, {
          role: change.role,
          userId: change.userId,
        });
    },
    onSuccess: async (_result, change) => {
      if (change.kind === 'add') setTarget(null);
      if (change.kind === 'remove') setRemoving(null);
      toast.success(
        change.kind === 'add'
          ? tm('added')
          : change.kind === 'remove'
            ? tm('removed')
            : t('settings_saved')
      );
      await client.invalidateQueries({ queryKey: ['mail', workspaceId] });
    },
    onError: (_error, change) => {
      if (change.kind === 'remove') setRemoving(null);
    },
  });
  const errorCode = memberErrorCode(save.error);
  const error = save.error
    ? errorCode
      ? tm(`error_${errorCode}`)
      : t('settings_save_failed')
    : null;
  const soleMember = mailbox.type === 'shared' && members.length === 1;
  const canDelete =
    mailbox.type === 'shared' &&
    mailbox.role === 'owner' &&
    !mailbox.groupPolicy;

  return (
    <section className="space-y-8">
      {canManage ? (
        <SettingsSection>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (target) save.mutate({ kind: 'add', role, target });
            }}
          >
            <SettingItemTab
              controlWidth="xl"
              title={
                <Label htmlFor="member-target">
                  {canSearch ? tm('picker_label') : t('group_member_email')}
                </Label>
              }
            >
              {canSearch ? (
                <MailMemberPicker
                  disabled={save.isPending}
                  id="member-target"
                  mailboxId={mailbox.id}
                  onChange={(next) => {
                    save.reset();
                    setTarget(next);
                  }}
                  value={target}
                  workspaceId={workspaceId}
                />
              ) : (
                <Input
                  id="member-target"
                  onChange={(event) => {
                    const email = event.target.value.trim();
                    setTarget(email ? { email, label: email } : null);
                  }}
                  placeholder={t('group_member_email_placeholder')}
                  required
                  type="email"
                  value={target?.email ?? ''}
                />
              )}
            </SettingItemTab>
            <SettingItemTab controlWidth="xl" title={t('group_member_role')}>
              <Select
                onValueChange={(next) => setRole(next as MailMailboxRole)}
                value={role}
              >
                <SelectTrigger aria-label={t('group_member_role')}>
                  <SelectValue
                    placeholder={t('group_member_role_placeholder')}
                  />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((item) => (
                    <SelectItem key={item} value={item}>
                      {roleLabel(item)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </SettingItemTab>
            <SettingsSectionFooter>
              <Button disabled={save.isPending || !target} type="submit">
                {save.isPending && save.variables?.kind === 'add' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : null}
                {t('group_add_member')}
              </Button>
            </SettingsSectionFooter>
          </form>
        </SettingsSection>
      ) : null}
      <SettingsSection>
        {error ? (
          <SettingsSectionMessage
            className="py-3"
            icon={<TriangleAlert className="size-4 shrink-0" />}
            tone="error"
          >
            {error}
          </SettingsSectionMessage>
        ) : null}
        {canManage && soleMember ? (
          <SettingsSectionMessage
            className="py-3"
            icon={<Info className="size-4 shrink-0" />}
          >
            {canDelete ? tm('sole_member_delete') : tm('sole_member')}
          </SettingsSectionMessage>
        ) : null}
        {members.map((member) => (
          <MailMemberRow
            disabled={save.isPending}
            key={member.userId}
            member={member}
            onRemove={() => {
              save.reset();
              setRemoving(member);
            }}
            onRoleChange={(next) =>
              save.mutate({ kind: 'role', role: next, userId: member.userId })
            }
            roleLabel={roleLabel}
            state={{
              editable: canEditMember(mailbox, member),
              removalGuard: removalGuard(mailbox, members, member),
              roleOptions: (roles.includes(member.role)
                ? roles
                : [member.role, ...roles]
              ).map((next) => ({
                guard: roleChangeGuard(mailbox, members, member, next),
                role: next,
              })),
            }}
          />
        ))}
      </SettingsSection>
      {canDelete ? (
        <MailSharedMailboxDangerZone
          address={mailbox.address}
          mailboxId={mailbox.id}
          onDeleted={onDeleted}
          workspaceId={workspaceId}
        />
      ) : null}
      <MailMemberRemoveDialog
        address={mailbox.address}
        groupMailbox={Boolean(mailbox.groupPolicy)}
        member={removing}
        onConfirm={() => {
          if (removing)
            save.mutate({ kind: 'remove', userId: removing.userId });
        }}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        pending={save.isPending}
      />
    </section>
  );
}
