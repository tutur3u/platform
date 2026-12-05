'use client';

import type { ResourceGrantWorkspace } from '@tuturuuu/internal-api/resource-grants';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '../../avatar';
import { Combobox, type ComboboxOption } from '../combobox';
import { isWorkspaceId } from './share-grant-helpers';

interface ShareWorkspacePickerProps {
  value: string | null;
  onChange: (workspaceId: string) => void;
  targets: ResourceGrantWorkspace[];
  ariaLabel: string;
  ariaDescribedBy?: string;
  invalid?: boolean;
  disabled?: boolean;
}

export function WorkspaceAvatar({
  workspace,
  fallbackName,
  className,
}: {
  workspace: ResourceGrantWorkspace | null;
  fallbackName: string;
  className?: string;
}) {
  const name = workspace?.name?.trim() || fallbackName;
  return (
    <Avatar className={className ?? 'size-5'}>
      {workspace?.avatarUrl ? (
        <AvatarImage src={workspace.avatarUrl} alt="" />
      ) : null}
      <AvatarFallback>
        <span className="font-medium text-2xs">
          {name.slice(0, 1).toUpperCase()}
        </span>
      </AvatarFallback>
    </Avatar>
  );
}

/**
 * Picks a grantee from the share targets, or takes a pasted workspace ID: the
 * "use this ID" entry appears only when the search text is a workspace UUID.
 */
export function ShareWorkspacePicker({
  value,
  onChange,
  targets,
  ariaLabel,
  ariaDescribedBy,
  invalid,
  disabled,
}: ShareWorkspacePickerProps) {
  const t = useTranslations('share-with-workspace');
  const [query, setQuery] = useState('');
  const [pastedId, setPastedId] = useState<string | null>(null);

  const options = useMemo<ComboboxOption[]>(() => {
    const list = targets.map((workspace) => ({
      value: workspace.id,
      label: workspace.name?.trim() || workspace.id,
      searchValue: `${workspace.name ?? ''} ${workspace.id}`,
      icon: (
        <WorkspaceAvatar
          workspace={workspace}
          fallbackName={t('unknown_workspace')}
        />
      ),
    }));
    if (pastedId && !targets.some((workspace) => workspace.id === pastedId)) {
      list.push({
        value: pastedId,
        label: pastedId,
        searchValue: pastedId,
        icon: <WorkspaceAvatar workspace={null} fallbackName="#" />,
      });
    }
    return list;
  }, [pastedId, t, targets]);

  return (
    <Combobox
      options={options}
      selected={value ?? ''}
      onChange={(next) => typeof next === 'string' && onChange(next)}
      placeholder={t('workspace_placeholder')}
      searchPlaceholder={t('workspace_search_placeholder')}
      emptyText={t('workspace_empty')}
      createText={t('workspace_use_id')}
      ariaLabel={ariaLabel}
      ariaDescribedBy={ariaDescribedBy}
      ariaInvalid={invalid}
      disabled={disabled}
      onSearchChange={setQuery}
      onOpenChange={(open) => !open && setQuery('')}
      onCreate={
        isWorkspaceId(query)
          ? (text: string) => {
              const id = text.trim().toLowerCase();
              setPastedId(id);
              return id;
            }
          : undefined
      }
    />
  );
}
