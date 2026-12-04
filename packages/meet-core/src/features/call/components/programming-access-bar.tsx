'use client';
import {
  Eye,
  Hand,
  LocateFixed,
  Minus,
  Pencil,
  Plus,
  ShieldCheck,
} from '@tuturuuu/icons';
import type { MeetProgrammingAccessChange } from '@tuturuuu/internal-api';
import type { ProgrammingAccess } from '@tuturuuu/realtime/meet';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  CODE_FONT_SIZES,
  type CoprogrammingPerson,
  type CoprogrammingRole,
} from '../lib/programming-access-view';
import { ProgrammingPermissions } from './programming-permissions';

const ROLE_ICON = { admin: ShieldCheck, editor: Pencil, viewer: Eye } as const;

/**
 * The strip above the shared code: this person's role, who is here, raised
 * hands and the host's permission controls.
 */
export function ProgrammingAccessBar({
  role,
  people,
  access,
  requested,
  following,
  fontSize,
  pending,
  hint,
  history,
  onFollow,
  onFontSize,
  onRaise,
  onChange,
}: {
  role: CoprogrammingRole;
  people: CoprogrammingPerson[];
  access: ProgrammingAccess;
  requested: boolean;
  following: boolean;
  fontSize: number;
  pending: boolean;
  /** Shown after a viewer tries to type. */
  hint: boolean;
  history?: ReactNode;
  onFollow: (value: boolean) => void;
  onFontSize: (value: number) => void;
  onRaise: (raise: boolean) => void;
  onChange: (change: MeetProgrammingAccessChange) => void;
}) {
  const t = useTranslations('meet.coprogramming');
  const RoleIcon = ROLE_ICON[role];
  const sizeIndex = CODE_FONT_SIZES.indexOf(
    fontSize as (typeof CODE_FONT_SIZES)[number]
  );
  const editors = people.filter((person) => person.edit);
  return (
    <div className="@container flex flex-wrap items-center gap-2 px-1">
      <Badge
        variant={role === 'viewer' ? 'outline' : 'secondary'}
        className="h-7"
      >
        <RoleIcon className="size-3.5" />
        {t(`role_${role}`)}
      </Badge>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="text-muted-foreground text-xs">
            {t('presence', { editors: editors.length, total: people.length })}
          </span>
        </TooltipTrigger>
        <TooltipContent>
          <ul className="space-y-0.5">
            {people.map((person) => (
              <li key={person.key}>
                {person.name}
                {' · '}
                {t(
                  person.admin
                    ? 'role_admin'
                    : person.edit
                      ? 'role_editor'
                      : 'role_viewer'
                )}
              </li>
            ))}
          </ul>
        </TooltipContent>
      </Tooltip>
      {hint && (
        <span role="status" className="text-muted-foreground text-xs">
          {t('view_only_hint')}
        </span>
      )}
      <div className="ml-auto flex items-center gap-1">
        {role === 'viewer' && (
          <Button
            variant={requested ? 'secondary' : 'outline'}
            size="sm"
            className="h-8"
            aria-pressed={requested}
            disabled={pending}
            onClick={() => onRaise(!requested)}
          >
            <Hand className="size-4" />
            {t(requested ? 'lower_hand' : 'raise_hand')}
          </Button>
        )}
        {role !== 'admin' && (
          <Button
            variant={following ? 'secondary' : 'ghost'}
            size="sm"
            className="h-8"
            aria-pressed={following}
            onClick={() => onFollow(!following)}
          >
            <LocateFixed className="size-4" />
            <span className="hidden @lg:inline">{t('follow_host')}</span>
          </Button>
        )}
        {history}
        <div
          className="flex items-center"
          role="group"
          aria-label={t('font_size')}
        >
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={t('font_smaller')}
            disabled={sizeIndex <= 0}
            onClick={() => onFontSize(CODE_FONT_SIZES[sizeIndex - 1]!)}
          >
            <Minus className="size-4" />
          </Button>
          <span className="w-7 text-center text-muted-foreground text-xs tabular-nums">
            {fontSize}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label={t('font_larger')}
            disabled={sizeIndex >= CODE_FONT_SIZES.length - 1}
            onClick={() => onFontSize(CODE_FONT_SIZES[sizeIndex + 1]!)}
          >
            <Plus className="size-4" />
          </Button>
        </div>
        {role === 'admin' && (
          <ProgrammingPermissions
            access={access}
            people={people}
            pending={pending}
            onChange={onChange}
          />
        )}
      </div>
    </div>
  );
}
