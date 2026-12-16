'use client';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { Label } from '@tuturuuu/ui/label';
import { useTranslations } from 'next-intl';
import { MeetSettingSelect } from './meet-setting-select';

/** One device picker row; `default` follows the operating system choice. */
export function DeviceSelectRow({
  kind,
  label,
  devices,
  value,
  disabled,
  unsupported,
  reason,
  onChange,
}: {
  kind: MediaDeviceKind;
  /** Fallback name for a device the browser has not labelled yet. */
  label: string;
  devices?: MediaDeviceInfo[];
  value: string;
  disabled: boolean;
  unsupported?: boolean;
  /** Why the device cannot be chosen here. */
  reason?: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('meet.call');
  const id = `meet-${kind}`;
  const hint = reason ?? (unsupported ? t('output_unsupported') : null);
  return (
    <SettingItemTab
      title={<Label htmlFor={id}>{t('device_select')}</Label>}
      description={hint ? <span id={`${id}-hint`}>{hint}</span> : undefined}
      controlWidth="xl"
    >
      <MeetSettingSelect
        id={id}
        ariaDescribedBy={hint ? `${id}-hint` : undefined}
        value={value}
        disabled={disabled || unsupported || !!reason}
        placeholder={t('system_default')}
        options={[
          { value: 'default', label: t('system_default') },
          ...(devices ?? [])
            .filter(
              (d) => d.kind === kind && d.deviceId && d.deviceId !== 'default'
            )
            .map((d, index) => ({
              value: d.deviceId,
              label: d.label || `${label} ${index + 1}`,
            })),
        ]}
        onValueChange={onChange}
      />
    </SettingItemTab>
  );
}
