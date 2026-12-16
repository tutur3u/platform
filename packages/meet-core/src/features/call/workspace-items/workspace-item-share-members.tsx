'use client';

import type { MeetWorkspaceItemSharingState } from '@tuturuuu/internal-api/meet-call';
import { UserPlus, X } from '@tuturuuu/icons';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ToolIconAction } from '../tools/tool-ui';

type GrantRole = 'viewer' | 'editor';

/**
 * The people a Slide deck or Sheet is shared with, and a row to give one
 * more workspace member a role. Admins and this viewer cannot be removed
 * here, so nobody locks themselves or the owner out from a call.
 */
export function WorkspaceItemShareMembers({
  sharing,
  selfId,
  busy,
  onGrant,
  onRevoke,
}: {
  sharing: MeetWorkspaceItemSharingState;
  selfId: string;
  busy: boolean;
  onGrant: (userId: string, role: GrantRole) => void;
  onRevoke: (userId: string) => void;
}) {
  const t = useTranslations('meet.call.workspace_items.sharing');
  const id = useId();
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<GrantRole>('viewer');
  const shared = new Set(sharing.members.map((member) => member.userId));
  const candidates = sharing.workspaceMembers.filter(
    (candidate) => !shared.has(candidate.userId)
  );

  return (
    <div className="flex flex-col gap-3">
      <p id={`${id}-members`} className="font-medium text-sm">
        {t('members_title')}
      </p>
      {sharing.members.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t('no_members')}</p>
      ) : (
        <ul
          aria-labelledby={`${id}-members`}
          className="flex max-h-48 flex-col divide-y overflow-y-auto rounded-lg border"
        >
          {sharing.members.map((member) => {
            const removable =
              member.role !== 'admin' && member.userId !== selfId;
            return (
              <li
                key={member.userId}
                className="flex min-w-0 items-center gap-2 px-3 py-2"
              >
                <span className="min-w-0 flex-1 truncate text-sm">
                  {member.displayName}
                </span>
                <Badge variant="secondary" size="sm">
                  {t(`roles.${member.role}`)}
                </Badge>
                {removable && (
                  <ToolIconAction
                    icon={X}
                    label={t('remove', { name: member.displayName })}
                    disabled={busy}
                    onClick={() => onRevoke(member.userId)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <form
        className="flex flex-col gap-2 @md:flex-row @md:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          if (!userId || busy) return;
          onGrant(userId, role);
          setUserId('');
        }}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Label htmlFor={`${id}-member`}>{t('add_member')}</Label>
          <Select
            value={userId}
            onValueChange={setUserId}
            disabled={busy || candidates.length === 0}
          >
            <SelectTrigger id={`${id}-member`}>
              <SelectValue
                placeholder={
                  candidates.length === 0
                    ? t('no_candidates')
                    : t('member_placeholder')
                }
              />
            </SelectTrigger>
            <SelectContent>
              {candidates.map((candidate) => (
                <SelectItem key={candidate.userId} value={candidate.userId}>
                  {candidate.displayName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-role`}>{t('role_label')}</Label>
          <Select
            value={role}
            onValueChange={(next) =>
              (next === 'viewer' || next === 'editor') && setRole(next)
            }
            disabled={busy}
          >
            <SelectTrigger id={`${id}-role`}>
              <SelectValue placeholder={t('role_placeholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="viewer">{t('roles.viewer')}</SelectItem>
              <SelectItem value="editor">{t('roles.editor')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button type="submit" size="sm" disabled={busy || !userId}>
          <UserPlus className="size-4" />
          {t('grant')}
        </Button>
      </form>
    </div>
  );
}
