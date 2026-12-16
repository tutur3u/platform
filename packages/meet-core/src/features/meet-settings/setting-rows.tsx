'use client';

import { SettingsField } from '@tuturuuu/ui/custom/settings-field';
import { Input } from '@tuturuuu/ui/input';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { type ComponentProps, type ReactNode, useState } from 'react';
import {
  MeetSettingSelect,
  type MeetSettingOption,
} from '../call/components/meet-setting-select';
import type { MeetSettingKey } from './setting-access';
import { useSettingSource } from './setting-source';
import type { SettingsPatch, SettingValues } from './setting-values';

type Key = keyof SettingValues & MeetSettingKey;
type BooleanKey = {
  [K in Key]: NonNullable<SettingValues[K]> extends boolean ? K : never;
}[Key];
type FieldProps = Parameters<
  ComponentProps<typeof SettingsField>['children']
>[0];

/** A setting's control: its value, whether it can change, and why not. */
export function useSetting(key: Key) {
  const source = useSettingSource();
  const reason = source.reason(key);
  return {
    source,
    reason,
    known: source.values !== null,
    disabled: reason !== null || source.values === null,
  };
}

/** One setting by name, with the reason it cannot be changed, if any. */
export function SettingRow({
  setting,
  hint,
  children,
  ...row
}: Omit<
  ComponentProps<typeof SettingsField>,
  'label' | 'description' | 'children'
> & {
  setting: Key;
  /** Replaces the setting's own hint; null leaves it out. */
  hint?: ReactNode;
  children: (
    field: FieldProps,
    state: ReturnType<typeof useSetting>
  ) => ReactNode;
}) {
  const t = useTranslations('meet.settings');
  const state = useSetting(setting);
  const { own: reason, noticeId } = state.source.explain(setting);
  const line =
    hint === undefined
      ? t.has(`hints.${setting}`)
        ? t(`hints.${setting}` as 'hints.skipLobby')
        : null
      : hint;
  const own = reason && t(`reasons.${reason}`);
  return (
    <SettingsField
      {...row}
      label={t(`fields.${setting}` as 'fields.skipLobby')}
      description={
        line || own ? (
          <>
            {line}
            {line && own && ' '}
            {own}
          </>
        ) : undefined
      }
    >
      {(field) =>
        children(
          {
            ...field,
            'aria-describedby':
              [field['aria-describedby'], noticeId].filter(Boolean).join(' ') ||
              undefined,
          },
          state
        )
      }
    </SettingsField>
  );
}

/** A value this person may not see is named as such, never shown as off. */
export function UnknownValue() {
  const t = useTranslations('meet.settings');
  return <span className="text-muted-foreground text-sm">{t('unknown')}</span>;
}

export function SwitchSetting({
  setting,
  inverted = false,
  on = (value) => value === true,
  patch,
}: {
  setting: BooleanKey | 'transport';
  /** The switch is on while the setting is off. */
  inverted?: boolean;
  on?: (value: SettingValues[Key]) => boolean;
  patch?: (checked: boolean) => SettingsPatch;
}) {
  return (
    <SettingRow setting={setting} layout="compact">
      {(field, { source, known, disabled }) =>
        known ? (
          <Switch
            {...field}
            checked={on(source.values?.[setting]) !== inverted}
            disabled={disabled}
            onCheckedChange={(checked) =>
              source.save(
                patch?.(checked) ?? { [setting]: checked !== inverted }
              )
            }
          />
        ) : (
          <UnknownValue />
        )
      }
    </SettingRow>
  );
}

/** A choice from a list; `none` stands for a setting left unset. */
export function SelectSetting({
  setting,
  options,
  value,
  onChange,
  controlWidth = 'md',
}: {
  setting: Key;
  options: readonly MeetSettingOption[];
  value: (values: SettingValues) => string;
  onChange: (value: string) => SettingsPatch | null;
  controlWidth?: ComponentProps<typeof SettingsField>['controlWidth'];
}) {
  const t = useTranslations('meet.settings');
  return (
    <SettingRow setting={setting} controlWidth={controlWidth}>
      {(field, { source, disabled }) => (
        <MeetSettingSelect
          id={field.id}
          ariaDescribedBy={field['aria-describedby']}
          value={source.values ? value(source.values) : ''}
          disabled={disabled}
          placeholder={t(source.values ? 'choose' : 'unknown')}
          options={options}
          onValueChange={(next) => {
            const patch = onChange(next);
            if (patch) source.save(patch);
          }}
        />
      )}
    </SettingRow>
  );
}

/** Saves a whole number on Enter or when the field is left. */
export function NumberSetting({
  setting,
  hint,
  min,
  max,
  placeholder,
  empty,
}: {
  setting: 'maxParticipants';
  hint?: ReactNode;
  min: number;
  max: number;
  placeholder: string;
  /** What an emptied field saves. */
  empty: number | undefined;
}) {
  // Text still being typed; null shows the saved value.
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <SettingRow setting={setting} controlWidth="xs" hint={hint}>
      {(field, { source, disabled }) => {
        const saved = source.values?.[setting];
        const commit = () => {
          if (draft === null) return;
          setDraft(null);
          const next = draft === '' ? empty : Number(draft);
          if (
            next === undefined ||
            (Number.isInteger(next) && next >= min && next <= max)
          )
            source.save({ [setting]: next });
        };
        return (
          <Input
            {...field}
            type="number"
            inputMode="numeric"
            min={min}
            max={max}
            value={draft ?? saved ?? ''}
            disabled={disabled}
            placeholder={placeholder}
            onBlur={commit}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commit();
            }}
          />
        );
      }}
    </SettingRow>
  );
}
