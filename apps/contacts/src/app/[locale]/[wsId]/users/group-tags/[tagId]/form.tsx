'use client';

import { mountedFetch } from '@/lib/mounted-api';

import { useQuery } from '@tanstack/react-query';
import { Users, X } from '@tuturuuu/icons';
import { listWorkspaceUserGroups } from '@tuturuuu/internal-api/user-groups';
import type { UserGroup } from '@tuturuuu/types/primitives/UserGroup';
import { Button } from '@tuturuuu/ui/button';
import SearchBar from '@tuturuuu/ui/custom/search-bar';
import { Filter } from '@tuturuuu/ui/custom/user-filters';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export interface UserGroupFormProps {
  wsId: string;
  tagId: string;
}

export default function UserGroupForm({ wsId, tagId }: UserGroupFormProps) {
  const t = useTranslations();
  const router = useRouter();

  const [query, setQuery] = useState('');
  const [removingIds, setRemovingIds] = useState<string[]>([]);

  const workspaceGroupsQuery = useQuery({
    queryKey: ['workspaces', wsId, 'group-tags', 'user-groups', { query }],
    queryFn: async (): Promise<{ data: UserGroup[]; count: number }> => {
      const { count, data } = await listWorkspaceUserGroups(wsId, {
        pageSize: 100,
        q: query,
      });
      return { count, data };
    },
  });

  const userGroupsQuery = useQuery({
    queryKey: ['workspaces', wsId, 'groups', 'tags', tagId, { query }],
    queryFn: async (): Promise<{ data: UserGroup[]; count: number }> => {
      if (!tagId) return { data: [], count: 0 };
      const searchParams = new URLSearchParams({
        q: query,
      });
      const res = await mountedFetch(
        `/api/v1/workspaces/${wsId}/group-tags/${tagId}/user-groups?${searchParams.toString()}`,
        { cache: 'no-store' }
      );
      if (!res.ok) throw new Error('Failed to fetch user groups for tag');
      return await res.json();
    },
    enabled: !!tagId,
  });

  const groups = workspaceGroupsQuery.data?.data || [];
  const userGroups = userGroupsQuery.data?.data || [];

  const saveChange = async (path: string, init: RequestInit) => {
    try {
      const res = await mountedFetch(
        `/api/v1/workspaces/${wsId}/group-tags/${tagId}/user-groups${path}`,
        init
      );
      if (!res.ok) throw new Error(`Group tag change failed: ${res.status}`);
    } catch (error) {
      console.error(error);
      toast.error(t('common.error_saving'));
    }

    // A lost answer can still mean a saved change, so always read the list.
    router.refresh();
    await userGroupsQuery.refetch();
  };

  const handleNewGroups = (groupIds: string[]) =>
    saveChange('', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ groupIds }),
    });

  const handleRemoveGroup = async (groupId: string) => {
    setRemovingIds((ids) => [...ids, groupId]);
    await saveChange(`/${groupId}`, { method: 'DELETE' });
    setRemovingIds((ids) => ids.filter((id) => id !== groupId));
  };

  return (
    <>
      <div className="flex items-center gap-2">
        <SearchBar t={t} className={cn('w-full')} onSearch={setQuery} />
        <Filter
          title={t('ws-user-group-tags.add_group')}
          icon={<Users className="mr-2 h-4 w-4" />}
          options={groups.map((group) => ({
            label: group.name || t('common.unnamed'),
            value: group.id,
            // checked: userGroups.some((u) => u.id === user.id),
            // disabled: userGroups.some((u) => u.id === user.id),
          }))}
          onSet={handleNewGroups}
          sortCheckedFirst={false}
          className="border-solid"
          contentClassName="w-[min(calc(100vw-1rem),20rem)]"
          variant="secondary"
          align="end"
          hideSelected
        />
      </div>
      {userGroups.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-2">
          {userGroups.map((group) => (
            <div
              key={group.id}
              className="flex items-start justify-between gap-2 rounded-md border p-2"
            >
              <div className="flex items-center gap-2 p-2">
                <div className="flex flex-col">
                  <div className="font-semibold">
                    {group?.name || t('common.unnamed')}
                  </div>
                </div>
              </div>
              <Button
                size="xs"
                type="button"
                variant="destructive"
                aria-label={t('common.remove')}
                disabled={removingIds.includes(group.id)}
                onClick={() => handleRemoveGroup(group.id)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-4 rounded border border-dashed p-4 text-center font-semibold text-foreground/50 md:p-8">
          {t('ws-user-groups.no_groups')}
        </div>
      )}
    </>
  );
}
