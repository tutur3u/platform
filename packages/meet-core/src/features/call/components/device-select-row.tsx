'use client';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { Label } from '@tuturuuu/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';

/** One device picker row; `default` follows the operating system choice. */
export function DeviceSelectRow({
  kind,
  label,
  devices,
  value,
  disabled,
  unsupported,
  onChange,
}: {
  kind: MediaDeviceKind;
  /** Fallback name for a device the browser has not labelled yet. */
  label: string;
  devices?: MediaDeviceInfo[];
  value: string;
  disabled: boolean;
  unsupported?: boolean;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('meet.call');
  const id = `meet-${kind}`;
  return (
    <SettingItemTab
      title={<Label htmlFor={id}>{t('device_select')}</Label>}
      description={unsupported ? t('output_unsupported') : undefined}
      controlWidth="xl"
    >
      <Select
        value={value}
        disabled={disabled || unsupported}
        onValueChange={onChange}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={t('system_default')} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="default">{t('system_default')}</SelectItem>
          {devices
            ?.filter(
              (d) => d.kind === kind && d.deviceId && d.deviceId !== 'default'
            )
            .map((d, index) => (
              <SelectItem key={d.deviceId} value={d.deviceId}>
                {d.label || `${label} ${index + 1}`}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
    </SettingItemTab>
  );
}
