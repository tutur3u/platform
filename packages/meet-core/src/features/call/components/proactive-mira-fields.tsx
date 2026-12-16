'use client';

import {
  type EffectiveProactiveSettings,
  MEET_PROACTIVE_SERVER_LIMITS,
  type MeetProactiveSettings,
} from '@tuturuuu/realtime/meet';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useId, useState } from 'react';

type Patch = Partial<MeetProactiveSettings>;
type Fields = {
  values: EffectiveProactiveSettings;
  disabled: boolean;
  onChange: (patch: Patch) => void;
  /** Only the on and off switch, for a room that stores nothing more. */
  basic?: boolean;
  /** An element elsewhere on the page that says why these are disabled. */
  describedBy?: string;
};

/** The short wait people pick most, in seconds. */
const SHORT_WAIT = 5;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => String(from + index));
const SUGGESTION_MINUTES = ['5', '10', '15', '30'];

const ReasonId = createContext<string | undefined>(undefined);
const DescribedBy = ReasonId.Provider;

function SwitchRow({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <SettingItemTab
      title={<Label htmlFor={id}>{label}</Label>}
      description={hint}
      layout="compact"
    >
      <Switch
        id={id}
        aria-describedby={useContext(ReasonId)}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </SettingItemTab>
  );
}

function SelectRow({
  label,
  hint,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('meet.call.miraProactiveSettings');
  const id = useId();
  return (
    <SettingItemTab
      title={<Label htmlFor={id}>{label}</Label>}
      description={hint}
      controlWidth="sm"
    >
      <Select value={value} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger
          id={id}
          aria-describedby={useContext(ReasonId)}
          className="w-full"
        >
          <SelectValue placeholder={t('choose')} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingItemTab>
  );
}

/** Seconds field for a custom wait; it saves a valid value on blur or Enter. */
function CustomWait({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled: boolean;
  onChange: (seconds: number) => void;
}) {
  const t = useTranslations('meet.call.miraProactiveSettings');
  const id = useId();
  const [draft, setDraft] = useState(String(value));
  const max = MEET_PROACTIVE_SERVER_LIMITS.maxDelaySeconds;
  const seconds = Number(draft);
  const valid = Number.isInteger(seconds) && seconds >= 1 && seconds <= max;
  const commit = () => {
    if (valid && seconds !== value) onChange(seconds);
  };
  return (
    <SettingItemTab
      title={<Label htmlFor={id}>{t('custom_seconds')}</Label>}
      description={valid ? undefined : t('custom_seconds_range', { max })}
      controlWidth="xs"
    >
      <Input
        id={id}
        aria-describedby={useContext(ReasonId)}
        type="number"
        inputMode="numeric"
        min={1}
        max={max}
        value={draft}
        placeholder={t('seconds_placeholder')}
        aria-invalid={!valid}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          }
        }}
      />
    </SettingItemTab>
  );
}

/**
 * Proactive Mira controls for one meeting or the workspace's new ones. The
 * room enforces every value again and keeps limits within the server's maxima.
 */
export function ProactiveMiraFields({
  values,
  disabled,
  onChange,
  basic = false,
  describedBy,
}: Fields) {
  const t = useTranslations('meet.call.miraProactiveSettings');
  const [customWait, setCustomWait] = useState(
    ![0, SHORT_WAIT].includes(values.miraProactiveDelay)
  );
  const off = disabled || !values.miraProactive;
  const timing = customWait
    ? 'custom'
    : values.miraProactiveDelay === 0
      ? 'instant'
      : values.miraProactiveDelay === SHORT_WAIT
        ? 'short'
        : 'custom';
  const choices = (keys: readonly string[], prefix: string) =>
    keys.map((key) => ({
      value: key,
      label: t(`${prefix}.${key}` as Parameters<typeof t>[0]),
    }));
  const counts = (keys: string[], label: 'per_window' | 'questions') =>
    keys.map((key) => ({
      value: key,
      label: t(label, { count: Number(key) }),
    }));
  const enabled = (
    <SwitchRow
      label={t('enabled')}
      hint={t('enabled_hint')}
      checked={values.miraProactive}
      disabled={disabled}
      onChange={(miraProactive) => onChange({ miraProactive })}
    />
  );
  if (basic) return <DescribedBy value={describedBy}>{enabled}</DescribedBy>;
  return (
    <DescribedBy value={describedBy}>
      {enabled}
      <SelectRow
        label={t('timing')}
        hint={t('timing_hint')}
        value={timing}
        options={choices(['instant', 'short', 'custom'], 'timings')}
        disabled={off}
        onChange={(next) => {
          setCustomWait(next === 'custom');
          if (next === 'instant') onChange({ miraProactiveDelay: 0 });
          if (next === 'short') onChange({ miraProactiveDelay: SHORT_WAIT });
        }}
      />
      {timing === 'custom' && (
        <CustomWait
          key={values.miraProactiveDelay}
          value={values.miraProactiveDelay || 10}
          disabled={off}
          onChange={(miraProactiveDelay) => onChange({ miraProactiveDelay })}
        />
      )}
      <SelectRow
        label={t('confidence')}
        hint={t('confidence_hint')}
        value={values.miraProactiveConfidence}
        options={choices(['relaxed', 'balanced', 'strict'], 'confidences')}
        disabled={off}
        onChange={(next) =>
          onChange({
            miraProactiveConfidence:
              next as EffectiveProactiveSettings['miraProactiveConfidence'],
          })
        }
      />
      <SelectRow
        label={t('audience')}
        value={values.miraProactiveAudience}
        options={choices(['everyone', 'members'], 'audiences')}
        disabled={off}
        onChange={(next) =>
          onChange({
            miraProactiveAudience:
              next as EffectiveProactiveSettings['miraProactiveAudience'],
          })
        }
      />
      <SwitchRow
        label={t('typed')}
        checked={values.miraProactiveTyped}
        disabled={off}
        onChange={(miraProactiveTyped) => onChange({ miraProactiveTyped })}
      />
      <SwitchRow
        label={t('spoken')}
        checked={values.miraProactiveSpoken}
        disabled={off}
        onChange={(miraProactiveSpoken) => onChange({ miraProactiveSpoken })}
      />
      <SelectRow
        label={t('length')}
        value={values.miraProactiveLength}
        options={choices(['brief', 'standard', 'detailed'], 'lengths')}
        disabled={off}
        onChange={(next) =>
          onChange({
            miraProactiveLength:
              next as EffectiveProactiveSettings['miraProactiveLength'],
          })
        }
      />
      <SelectRow
        label={t('language')}
        value={values.miraProactiveLanguage}
        options={choices(['auto', 'vi', 'en'], 'languages')}
        disabled={off}
        onChange={(next) =>
          onChange({
            miraProactiveLanguage:
              next as EffectiveProactiveSettings['miraProactiveLanguage'],
          })
        }
      />
      <SelectRow
        label={t('room_limit')}
        value={String(values.miraProactiveRoomLimit)}
        options={counts(
          range(1, MEET_PROACTIVE_SERVER_LIMITS.perWindow),
          'per_window'
        )}
        disabled={off}
        onChange={(next) => onChange({ miraProactiveRoomLimit: Number(next) })}
      />
      <SelectRow
        label={t('account_limit')}
        value={String(values.miraProactiveAccountLimit)}
        options={counts(
          range(1, MEET_PROACTIVE_SERVER_LIMITS.perAccount),
          'per_window'
        )}
        disabled={off}
        onChange={(next) =>
          onChange({ miraProactiveAccountLimit: Number(next) })
        }
      />
      <SwitchRow
        label={t('suggestions')}
        hint={t('suggestions_hint')}
        checked={values.miraSuggestions}
        disabled={disabled}
        onChange={(miraSuggestions) => onChange({ miraSuggestions })}
      />
      <SelectRow
        label={t('suggestion_questions')}
        value={String(values.miraSuggestionQuestions)}
        options={counts(range(2, 10), 'questions')}
        disabled={disabled || !values.miraSuggestions}
        onChange={(next) => onChange({ miraSuggestionQuestions: Number(next) })}
      />
      <SelectRow
        label={t('suggestion_minutes')}
        value={String(values.miraSuggestionMinutes)}
        options={[
          ...new Set([
            ...SUGGESTION_MINUTES,
            String(values.miraSuggestionMinutes),
          ]),
        ]
          .sort((a, b) => Number(a) - Number(b))
          .map((key) => ({
            value: key,
            label: t('minutes', { count: Number(key) }),
          }))}
        disabled={disabled || !values.miraSuggestions}
        onChange={(next) => onChange({ miraSuggestionMinutes: Number(next) })}
      />
    </DescribedBy>
  );
}
