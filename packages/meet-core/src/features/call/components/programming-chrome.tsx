'use client';
import { Hand, Minus, Plus } from '@tuturuuu/icons';
import type { WorkbenchPanel } from '@tuturuuu/programming-ui';
import type { PlaygroundExecutionResult } from '@tuturuuu/types/primitives/playgrounds';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuItem,
} from '@tuturuuu/ui/dropdown-menu';
import { useTranslations } from 'next-intl';
import {
  CODE_FONT_SIZES,
  type CoprogrammingPerson,
} from '../lib/programming-access-view';
import { ProgrammingPermissions } from './programming-permissions';
import { ProgrammingRunHistory } from './programming-run-history';
import type { useProgrammingAccess } from './use-programming-access';

type Coprogramming = ReturnType<typeof useProgrammingAccess>;

/** Everyone in the room with what they may do, admins first. */
function PeopleList({ people }: { people: readonly CoprogrammingPerson[] }) {
  const t = useTranslations('meet.coprogramming');
  return (
    <ul className="space-y-1 text-sm">
      {people.map((person) => (
        <li key={person.key} className="flex items-center gap-3">
          <span className="min-w-0 flex-1 truncate">{person.name}</span>
          <span className="shrink-0 text-muted-foreground text-xs">
            {t(
              person.admin
                ? 'role_admin'
                : person.edit
                  ? 'role_editor'
                  : 'role_viewer'
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Text size and following, as items of the workbench menu. */
function SettingsItems({ coprogramming }: { coprogramming: Coprogramming }) {
  const t = useTranslations('meet.coprogramming');
  const { fontSize, setFontSize, following, setFollowing, role } =
    coprogramming;
  const index = CODE_FONT_SIZES.indexOf(
    fontSize as (typeof CODE_FONT_SIZES)[number]
  );
  return (
    <>
      <DropdownMenuGroup
        aria-label={t('font_size')}
        className="flex items-center gap-1 pl-2"
      >
        <span className="flex-1 text-sm">{t('font_size')}</span>
        <DropdownMenuItem
          aria-label={t('font_smaller')}
          disabled={index <= 0}
          onSelect={() => setFontSize(CODE_FONT_SIZES[index - 1]!)}
        >
          <Minus className="size-4" />
        </DropdownMenuItem>
        <output className="w-5 text-center text-muted-foreground text-xs tabular-nums">
          {fontSize}
        </output>
        <DropdownMenuItem
          aria-label={t('font_larger')}
          disabled={index >= CODE_FONT_SIZES.length - 1}
          onSelect={() => setFontSize(CODE_FONT_SIZES[index + 1]!)}
        >
          <Plus className="size-4" />
        </DropdownMenuItem>
      </DropdownMenuGroup>
      {role !== 'admin' && (
        <DropdownMenuCheckboxItem
          indicator="end"
          checked={following}
          onCheckedChange={setFollowing}
        >
          {t('follow_host')}
        </DropdownMenuCheckboxItem>
      )}
    </>
  );
}

/** A viewer's one visible control: ask to edit, or take the request back. */
function AskToEdit({ coprogramming }: { coprogramming: Coprogramming }) {
  const t = useTranslations('meet.coprogramming');
  const { requested } = coprogramming.capabilities;
  return (
    <Button
      variant={requested ? 'secondary' : 'outline'}
      size="sm"
      className="h-8 shrink-0"
      aria-pressed={requested}
      disabled={coprogramming.pending}
      onClick={() => coprogramming.raise(!requested)}
    >
      <Hand aria-hidden="true" className="size-4" />
      <span className="@max-md:sr-only">
        {t(requested ? 'lower_hand' : 'raise_hand')}
      </span>
    </Button>
  );
}

/**
 * What the room adds to the workbench's one toolbar and its menu: who is
 * here, run history, permissions, text size, following and asking to edit.
 */
export function useProgrammingChrome({
  coprogramming,
  readRun,
}: {
  coprogramming: Coprogramming;
  /** Absent where the resource has no runs to look back at. */
  readRun?: (runId: string) => Promise<PlaygroundExecutionResult>;
}) {
  const t = useTranslations('meet.coprogramming');
  const { people, role, access } = coprogramming;
  const panels: WorkbenchPanel[] = [];
  if (people.length > 0)
    panels.push({
      id: 'people',
      label: t('presence', {
        editors: people.filter((person) => person.edit).length,
        total: people.length,
      }),
      content: <PeopleList people={people} />,
    });
  if (role === 'admin')
    panels.push({
      id: 'permissions',
      label: t('permissions'),
      count: access.requests.length,
      content: (
        <ProgrammingPermissions
          access={access}
          people={people}
          pending={coprogramming.pending}
          onChange={(change) => coprogramming.change(change)}
        />
      ),
    });
  if (readRun)
    panels.push({
      id: 'run-history',
      label: t('run_history'),
      content: (
        <ProgrammingRunHistory runs={coprogramming.runs} read={readRun} />
      ),
    });
  return {
    panels,
    settings: <SettingsItems coprogramming={coprogramming} />,
    lead:
      role === 'viewer' ? (
        <AskToEdit coprogramming={coprogramming} />
      ) : undefined,
    hint: coprogramming.hint ? t('view_only_hint') : undefined,
  };
}
