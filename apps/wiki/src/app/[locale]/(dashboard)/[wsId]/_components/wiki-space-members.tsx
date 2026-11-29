'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { WorkspacePeoplePicker } from '@tuturuuu/ui/custom/workspace-people-picker';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { LoadingRegion, SkeletonLine } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { type WikiSpaceRole, wikiSpaceRoles } from '@tuturuuu/wiki-core/source';
import { useTranslations } from 'next-intl';
import { wikiClient, wikiKeys } from './wiki-queries';

export function WikiSpaceMembers({
  wsId,
  spaceSlug,
}: {
  wsId: string;
  spaceSlug: string;
}) {
  const t = useTranslations('wiki.members');
  const queryClient = useQueryClient();
  const client = wikiClient(wsId);
  const key = wikiKeys.members(wsId, spaceSlug);
  const members = useQuery({
    queryKey: key,
    queryFn: () => client.listMembers(spaceSlug).then((data) => data.members),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const put = useMutation({
    mutationFn: (member: { user_id: string; role: WikiSpaceRole }) =>
      client.putMember(spaceSlug, member),
    onSuccess: refresh,
    onError: () => toast.error(t('failed')),
  });
  const remove = useMutation({
    mutationFn: (userId: string) => client.deleteMember(spaceSlug, userId),
    onSuccess: refresh,
    onError: () => toast.error(t('failed')),
  });
  const busy = put.isPending || remove.isPending;

  return (
    <div className="space-y-4">
      <WorkspacePeoplePicker
        disabled={busy}
        excludedPeople={(members.data ?? []).map((member) => ({
          kind: 'member' as const,
          id: member.user_id,
        }))}
        labels={{
          trigger: t('add'),
          search: t('search_placeholder'),
          minimumQuery: t('minimum_query'),
          loading: t('searching'),
          empty: t('no_people'),
          error: t('search_error'),
          retry: t('retry'),
          contact: t('contact'),
          member: t('member'),
        }}
        memberOnly
        onSelect={(person) =>
          put.mutate({ user_id: person.id, role: 'viewer' })
        }
        workspaceId={wsId}
      />
      {members.isPending ? (
        // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
        <LoadingRegion className="space-y-2" srLabel={t('loading')}>
          <SkeletonLine />
          <SkeletonLine />
        </LoadingRegion>
      ) : members.isError ? (
        <p className="text-destructive text-sm" role="alert">
          {t('load_failed')}
        </p>
      ) : members.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t('empty')}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {members.data.map((member) => (
            <li
              className="flex items-center gap-2 px-3 py-2"
              key={member.user_id}
            >
              <span className="min-w-0 flex-1 truncate text-sm">
                {member.name ?? member.user_id}
              </span>
              <Select
                disabled={busy}
                onValueChange={(role) =>
                  put.mutate({
                    user_id: member.user_id,
                    role: role as WikiSpaceRole,
                  })
                }
                value={member.role}
              >
                <SelectTrigger
                  aria-label={t('role_label', {
                    name: member.name ?? member.user_id,
                  })}
                  className="h-8 w-28"
                >
                  <SelectValue placeholder={t('role_placeholder')} />
                </SelectTrigger>
                <SelectContent>
                  {wikiSpaceRoles.map((role) => (
                    <SelectItem key={role} value={role}>
                      {t(`role_${role}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                aria-label={t('remove', {
                  name: member.name ?? member.user_id,
                })}
                disabled={busy}
                onClick={() => remove.mutate(member.user_id)}
                size="icon"
                variant="ghost"
              >
                <X aria-hidden className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
