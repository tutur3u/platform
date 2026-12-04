'use client';
import { Check, Hand, ShieldCheck, Undo2, X } from '@tuturuuu/icons';
import type { MeetProgrammingAccessChange } from '@tuturuuu/internal-api';
import type { ProgrammingAccess } from '@tuturuuu/realtime/meet';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Separator } from '@tuturuuu/ui/separator';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import type { CoprogrammingPerson } from '../lib/programming-access-view';

function SwitchRow({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <Label htmlFor={id}>{label}</Label>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  );
}

/** A room admin's controls for who may edit, run and show cursors. */
export function ProgrammingPermissions({
  access,
  people,
  pending,
  onChange,
}: {
  access: ProgrammingAccess;
  people: CoprogrammingPerson[];
  pending: boolean;
  onChange: (change: MeetProgrammingAccessChange) => void;
}) {
  const t = useTranslations('meet.coprogramming');
  const requests = access.requests;
  const others = people.filter((person) => !person.admin);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8">
          <ShieldCheck className="size-4" />
          {t('permissions')}
          {requests.length > 0 && (
            <Badge variant="secondary" className="h-5">
              {requests.length}
            </Badge>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-3">
        <div className="space-y-1">
          <SwitchRow
            label={t('everyone_edit')}
            checked={access.everyoneEdit}
            disabled={pending}
            onChange={(value) => onChange({ everyoneEdit: value })}
          />
          <SwitchRow
            label={t('everyone_run')}
            checked={access.everyoneRun}
            disabled={pending}
            onChange={(value) => onChange({ everyoneRun: value })}
          />
          <SwitchRow
            label={t('everyone_cursors')}
            checked={access.everyoneCursors}
            disabled={pending}
            onChange={(value) => onChange({ everyoneCursors: value })}
          />
        </div>
        {requests.length > 0 && (
          <>
            <Separator className="my-2" />
            <p className="pb-1 font-medium text-muted-foreground text-xs">
              {t('requests')}
            </p>
            <ul className="space-y-1">
              {requests.map((request) => (
                <li
                  key={request.key}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="flex min-w-0 items-center gap-1.5 text-sm">
                    <Hand className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{request.name}</span>
                  </span>
                  <span className="flex shrink-0 gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      aria-label={t('approve_named', { name: request.name })}
                      disabled={pending}
                      onClick={() =>
                        onChange({
                          request: { key: request.key, approve: true },
                        })
                      }
                    >
                      <Check className="size-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      aria-label={t('deny_named', { name: request.name })}
                      disabled={pending}
                      onClick={() =>
                        onChange({
                          request: { key: request.key, approve: false },
                        })
                      }
                    >
                      <X className="size-4" />
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        <Separator className="my-2" />
        {others.length === 0 ? (
          <p className="py-2 text-muted-foreground text-sm">
            {t('no_participants')}
          </p>
        ) : (
          <ul className="max-h-56 space-y-1 overflow-y-auto">
            <li className="grid grid-cols-[1fr_auto_auto] gap-3 pb-1 text-muted-foreground text-xs">
              <span>{t('participant')}</span>
              <span>{t('edit')}</span>
              <span>{t('run')}</span>
            </li>
            {others.map((person) => (
              <li
                key={person.key}
                className="grid grid-cols-[1fr_auto_auto] items-center gap-3"
              >
                <span className="truncate text-sm">{person.name}</span>
                <Switch
                  aria-label={t('edit_named', { name: person.name })}
                  checked={person.edit}
                  disabled={pending || access.everyoneEdit}
                  onCheckedChange={(edit) =>
                    onChange({ key: person.key, edit })
                  }
                />
                <Switch
                  aria-label={t('run_named', { name: person.name })}
                  checked={person.run}
                  disabled={pending || access.everyoneRun}
                  onCheckedChange={(run) => onChange({ key: person.key, run })}
                />
              </li>
            ))}
          </ul>
        )}
        <Separator className="my-2" />
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start"
          disabled={pending}
          onClick={() => onChange({ takeBack: true })}
        >
          <Undo2 className="size-4" />
          {t('take_back')}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
