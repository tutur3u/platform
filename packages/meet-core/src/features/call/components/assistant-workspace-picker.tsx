'use client';

import { Building2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useVisibleWorkspaces } from '@tuturuuu/ui/hooks/use-visible-workspaces';
import { useWorkspaceActor } from '@tuturuuu/ui/hooks/use-workspace-visibility';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { LoadingRegion, Skeleton } from '@tuturuuu/ui/skeleton';
import { useTranslations } from 'next-intl';
export function AssistantWorkspacePicker({
  value,
  onChange,
  accountId,
}: {
  value: string;
  onChange: (value: string) => void;
  accountId: string | null;
}) {
  const t = useTranslations('meet.call');
  const { workspaces, allowed, actor } = useAssistantWorkspaceSelection(
    value,
    accountId
  );
  const choices =
    workspaces.data?.filter(
      (workspace) => workspace.personal || workspace.access_type === 'member'
    ) ?? [];
  const unavailable =
    !accountId ||
    actor?.actorId !== accountId ||
    workspaces.isLoading ||
    workspaces.isError ||
    choices.length === 0;
  const feedback = workspaces.isError
    ? t('assistant_workspace_error')
    : !workspaces.isLoading && choices.length === 0
      ? t('assistant_workspace_empty')
      : null;
  return (
    <div className="space-y-1 border-b px-3 py-2">
      <div className="flex items-center gap-2">
        <Building2 className="size-4 shrink-0 text-muted-foreground" />
        {workspaces.isLoading ? (
          <LoadingRegion
            srLabel={t('assistant_workspace_loading')}
            className="min-w-0 flex-1"
          >
            <Skeleton aria-hidden="true" className="h-8 w-full" />
          </LoadingRegion>
        ) : (
          <Select
            value={allowed ? value : ''}
            onValueChange={onChange}
            disabled={unavailable}
          >
            <SelectTrigger
              className="h-8 min-w-0 text-xs"
              aria-label={t('assistant_workspace')}
            >
              <SelectValue placeholder={t('assistant_workspace')} />
            </SelectTrigger>
            <SelectContent>
              {workspaces.data?.some((workspace) => workspace.personal) && (
                <SelectItem value="personal">
                  {t('assistant_personal_workspace')}
                </SelectItem>
              )}
              {workspaces.data
                ?.filter(
                  (workspace) =>
                    !workspace.personal && workspace.access_type === 'member'
                )
                .map((workspace) => (
                  <SelectItem key={workspace.id} value={workspace.id}>
                    {workspace.name ?? workspace.id}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {feedback && (
        <div className="flex items-center justify-between gap-2 pl-6">
          <p
            role={workspaces.isError ? 'alert' : 'status'}
            className="text-muted-foreground text-xs"
          >
            {feedback}
          </p>
          {workspaces.isError && (
            <Button
              variant="ghost"
              size="sm"
              className="h-8 shrink-0 text-xs"
              disabled={
                !accountId ||
                actor?.actorId !== accountId ||
                workspaces.isFetching
              }
              onClick={() => void workspaces.refetch()}
            >
              {t('assistant_workspace_retry')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function useAssistantWorkspaceSelection(
  value: string,
  accountId: string | null,
  enabled = true
) {
  const actor = useWorkspaceActor();
  const workspaces = useVisibleWorkspaces(
    enabled && Boolean(accountId) && actor?.actorId === accountId
  );
  const allowsWorkspace = (workspace: string) =>
    enabled &&
    actor?.actorId === accountId &&
    !workspaces.isError &&
    Boolean(
      workspaces.data?.some((entry) =>
        workspace === 'personal'
          ? entry.personal
          : entry.id === workspace &&
            !entry.personal &&
            entry.access_type === 'member'
      )
    );
  return {
    workspaces,
    allowed: allowsWorkspace(value),
    value,
    actor,
    allowsWorkspace,
  };
}

export function isCurrentAssistantWorkspace(
  current: {
    allowed: boolean;
    value: string;
    actor: { assertActive: () => void } | null;
  },
  requested: { value: string; actor: { assertActive: () => void } | null }
) {
  if (
    !current.allowed ||
    !current.actor ||
    current.value !== requested.value ||
    current.actor !== requested.actor
  )
    return false;
  try {
    current.actor.assertActive();
    return true;
  } catch {
    return false;
  }
}
