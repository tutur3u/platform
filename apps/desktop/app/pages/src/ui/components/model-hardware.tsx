import { useQuery } from '@tanstack/react-query';
import { Check, Copy } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import { toast } from '@tuturuuu/ui/sonner';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { copyText } from '../lib/clipboard';
import { machineText, sharedMemory } from '../lib/machine-info';
import { machineNowQuery, machineQuery } from '../local-ai-api';
import { filesize } from './local-job-progress';
import { LoadedModels, MemoryLimit } from './model-memory';
import { memorySize } from './model-row';
import { SettingsRow, SettingsSection } from './settings-section';

/** What this computer can give a model, and how busy it is now. Read for this page only, and sent nowhere. */
export function HardwarePage() {
  const { t, language, errorMessage } = useI18n();
  const { data: machine, error } = useQuery(machineQuery);
  const now = useQuery(machineNowQuery).data;
  const [copied, setCopied] = useState(false);
  if (error) return <p role="alert" className="text-destructive text-sm">{errorMessage(error)}</p>;
  if (!machine) return null;
  const size = (bytes: number) => memorySize(bytes, language);
  const disk = (bytes: number) => filesize(bytes, language);
  const cores = (n: number) => t('hardware.cores', { n });
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
  const most = t(sharedMemory(machine) ? 'hardware.gpuLimit' : 'hardware.modelLimit');
  const free = now?.freeBytes ?? machine.freeBytes;
  const use = now?.processor;
  const copy = async () => {
    const labels = { chip: t('hardware.chip'), processor: t('hardware.processor'), memory: t('hardware.memory'), most, free: t('hardware.free'), use: t('hardware.use'), disk: t('hardware.disk') };
    if (await copyText(machineText(labels, machine, now, { size, disk, cores, percent: percent.format }))) {
      setCopied(true);
      toast.success(t('hardware.copied'));
    } else toast.error(t('hardware.copyFailed'));
  };
  return (
    <>
      <SettingsSection id="computer" title={t('hardware.computer')} description={t('models.machinePrivate')}
        action={<Button type="button" size="sm" variant="outline" className="h-8" onClick={() => void copy()}>{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{t('hardware.copy')}</Button>}>
        {machine.chip && <Figure label={t('hardware.chip')} value={machine.chip} />}
        <Figure label={t('hardware.processor')} value={`${cores(machine.cores)} · ${machine.arch}`} />
        <Figure label={t('hardware.memory')} value={size(machine.memoryBytes)} />
        <Figure label={most} hint={t(sharedMemory(machine) ? 'hardware.gpuLimitHint' : 'hardware.modelLimitHint')} value={size(machine.usableBytes)} />
        {machine.diskFreeBytes !== undefined && <Figure label={t('hardware.disk')} value={disk(machine.diskFreeBytes)} />}
      </SettingsSection>
      {(free !== undefined || use !== undefined) && (
        <SettingsSection id="now" title={t('hardware.now')}>
          {free !== undefined && <Meter label={t('hardware.memory')} value={t('models.machineFree', { free: size(free) })} part={1 - free / machine.memoryBytes} says={t('hardware.memoryUsed', { used: size(machine.memoryBytes - free), total: size(machine.memoryBytes) })} />}
          {use !== undefined && <Meter label={t('hardware.use')} value={percent.format(use)} part={use} />}
        </SettingsSection>
      )}
      <LoadedModels />
      <MemoryLimit />
      {machine.apps.length > 0 && (
        <SettingsSection id="apps" title={t('hardware.apps')} description={t('hardware.appsHint')}>
          {machine.apps.map((app) => <Figure key={app.name} label={app.name} value={size(app.bytes)} />)}
        </SettingsSection>
      )}
    </>
  );
}

function Figure({ label, hint, value }: { label: string; hint?: string; value: string }) {
  return <SettingsRow label={label} hint={hint}><span className="text-sm tabular-nums">{value}</span></SettingsRow>;
}

/** A live figure with a bar. The figure itself is always written out. */
function Meter({ label, value, part, says }: { label: string; value: string; part: number; says?: string }) {
  return (
    <div className="space-y-2 p-4 md:px-5">
      <div className="flex items-baseline justify-between gap-4 text-sm"><span data-slot="settings-row-title" className="font-medium">{label}</span><span className="tabular-nums">{value}</span></div>
      <Progress value={100 * Math.min(1, Math.max(0, part))} aria-label={label} aria-valuetext={says ?? value} className="h-1.5" />
      {says && <p data-slot="settings-row-description" className="text-muted-foreground text-sm">{says}</p>}
    </div>
  );
}
