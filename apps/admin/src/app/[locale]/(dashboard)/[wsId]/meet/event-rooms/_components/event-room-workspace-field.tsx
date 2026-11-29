'use client';

import { Building2, Check, ChevronsUpDown, Loader2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@tuturuuu/ui/command';
import { useVisibleWorkspaces } from '@tuturuuu/ui/hooks/use-visible-workspaces';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/**
 * Owning workspace for an event room. It is chosen once at creation; the
 * backing meeting belongs to it, and it grants no administration rights.
 */
export function EventRoomWorkspaceField({
  id,
  value,
  locked,
  invalid,
  onChange,
}: {
  id: string;
  value: string;
  locked: boolean;
  invalid: boolean;
  onChange: (wsId: string) => void;
}) {
  const t = useTranslations('meet-event-rooms');
  const [open, setOpen] = useState(false);
  const { data: workspaces, isLoading } = useVisibleWorkspaces(!locked);
  const selected = workspaces?.find((workspace) => workspace.id === value);
  const label = selected?.name || value || t('workspace_select');

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          role="combobox"
          variant="outline"
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          disabled={locked}
          className="h-10 w-full justify-between"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className={cn('truncate', !selected && value && 'font-mono')}>
              {label}
            </span>
          </span>
          {!locked &&
            (isLoading ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            ) : (
              <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
            ))}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(34rem,calc(100vw-2rem))] p-0">
        <Command>
          <CommandInput placeholder={t('workspace_search_placeholder')} />
          <CommandList>
            <CommandEmpty>{t('workspace_empty')}</CommandEmpty>
            <CommandGroup>
              {(workspaces ?? []).map((workspace) => (
                <CommandItem
                  key={workspace.id}
                  value={`${workspace.name ?? ''} ${workspace.id}`}
                  onSelect={() => {
                    onChange(workspace.id);
                    setOpen(false);
                  }}
                >
                  <Building2 className="h-4 w-4 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {workspace.name || workspace.id}
                    </span>
                    <span className="block truncate font-mono text-muted-foreground text-xs">
                      {workspace.id}
                    </span>
                  </span>
                  <Check
                    className={cn(
                      'h-4 w-4',
                      value === workspace.id ? 'opacity-100' : 'opacity-0'
                    )}
                  />
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
