'use client';
import { useReportTranslation } from './report-translation';
import { useQuery } from '@tanstack/react-query';
import { getFinanceReportSettings } from '@tuturuuu/internal-api/finance';
import { useId } from 'react';
import { useWorkspaceActor } from '../../../../hooks/use-workspace-visibility';
import { Label } from '../../label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../select';
import { Switch } from '../../switch';

type Override = boolean | null;
type SettingProps = {
  wsId: string;
  categoryId?: string;
  transactionId?: string;
  disabled: boolean;
};
function useReportSettings({ wsId, categoryId, transactionId }: SettingProps) {
  const actor = useWorkspaceActor();
  return useQuery({
    queryKey: [
      'finance-report-settings',
      wsId,
      actor?.actorId,
      categoryId,
      transactionId,
    ],
    enabled: !!actor,
    queryFn: async () => {
      if (!actor) throw new Error('Workspace account unavailable');
      actor.assertActive();
      const result = await getFinanceReportSettings(wsId, {
        categoryId: categoryId || undefined,
        transactionId,
      });
      actor.assertActive();
      return result;
    },
    gcTime: 0,
    retry: false,
  });
}
export function CategoryScope(
  props: SettingProps & { value?: boolean; onChange: (next: boolean) => void }
) {
  const t = useReportTranslation();
  const { data, isError } = useReportSettings(props);
  const id = useId();
  if (isError)
    return (
      <p role="alert" className="text-destructive text-sm">
        {t('settings-error')}
      </p>
    );
  if (!data?.available || !data.canManage) return null;
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border p-3">
      <div className="space-y-1">
        <Label htmlFor={id}>{t('exclude')}</Label>
        <p id={id + '-help'} className="text-muted-foreground text-xs">
          {t('impact')}
        </p>
      </div>
      <Switch
        id={id}
        disabled={props.disabled}
        checked={props.value ?? data.defaultValue}
        onCheckedChange={props.onChange}
        aria-describedby={id + '-help'}
      />
    </div>
  );
}

export function ReportPicker({
  value,
  onChange,
  defaultValue,
  disabled,
}: {
  value: Override;
  onChange: (next: Override) => void;
  defaultValue?: boolean;
  disabled: boolean;
}) {
  const t = useReportTranslation();
  const id = useId();
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{t('as')}</Label>
      <Select
        disabled={disabled}
        value={value === null ? 'inherit' : value ? 'capital' : 'everyday'}
        onValueChange={(v) =>
          onChange(v === 'inherit' ? null : v === 'capital')
        }
      >
        <SelectTrigger id={id} aria-describedby={id + '-help'}>
          <SelectValue placeholder={t('choose')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="inherit">
            {defaultValue === undefined
              ? t('inherit')
              : t('default', {
                  scope: defaultValue ? t('capital') : t('everyday'),
                })}
          </SelectItem>
          <SelectItem value="everyday">{t('everyday')}</SelectItem>
          <SelectItem value="capital">{t('capital')}</SelectItem>
        </SelectContent>
      </Select>
      <p id={id + '-help'} className="text-muted-foreground text-xs">
        {t('help')}
      </p>
    </div>
  );
}
export function TransactionScope(
  props: SettingProps & { value?: Override; onChange: (next: Override) => void }
) {
  const t = useReportTranslation();
  const { data, isError } = useReportSettings(props);
  if (isError)
    return (
      <p role="alert" className="text-destructive text-sm">
        {t('settings-error')}
      </p>
    );
  if (!data?.available) return null;
  return (
    <ReportPicker
      disabled={props.disabled}
      defaultValue={data.defaultValue}
      value={props.value === undefined ? data.override : props.value}
      onChange={props.onChange}
    />
  );
}
