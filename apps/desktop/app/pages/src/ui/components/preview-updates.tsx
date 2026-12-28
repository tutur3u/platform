import { GitBranch, PackageCheck, RefreshCw, RotateCw, TimerReset } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Switch } from '@tuturuuu/ui/switch';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useI18n } from '../i18n';
import { DateText } from './date-text';
import { Setting } from './setting-parts';
import { SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

type Channel = 'stable' | 'nightly';
type Phase = 'fetch' | 'build' | 'tests' | 'ready' | 'active' | 'failed';
type Status = {
  channel: Channel;
  automatic: boolean;
  sync: false;
  feed: null | {
    phase: Phase;
    revision: string;
    lastGood: string | null;
    updatedAt: string;
    compatibility: 'unknown';
  };
};
type Bridge = {
  onStatus?(receive: (value: Status) => void): () => void;
  getStatus(): Promise<Status>;
  preferences(channel: Channel, automatic: boolean): Promise<Status>;
  restart(): Promise<boolean>;
};
const phases = {
  en: { fetch: 'Downloading', build: 'Building', tests: 'Testing', ready: 'Ready for review', active: 'Active', failed: 'Failed' },
  vi: { fetch: 'Đang tải', build: 'Đang biên dịch', tests: 'Đang kiểm thử', ready: 'Chờ duyệt', active: 'Đang chạy', failed: 'Thất bại' },
};

/** Local builds of the preview app: which channel is watched, and what its last report says. */
export function PreviewUpdates() {
  const { language } = useI18n();
  const t = (en: string, vi: string) => language === 'vi' ? vi : en;
  const bridge = (window as Window & { nightly?: Bridge }).nightly;
  const [status, setStatus] = useState<Status>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState<string>();

  useEffect(() => {
    if (!bridge) return;
    let current = true;
    let received = false;
    const unsubscribe = bridge.onStatus?.(value => {
      if (!current) return;
      received = true;
      setStatus(value);
    });
    bridge.getStatus().then(value => { if (current && !received) setStatus(value); },
      () => { if (current && !received) setError(true); });
    return () => { current = false; unsubscribe?.(); };
  }, [bridge]);

  async function apply(action: () => Promise<Status | boolean>) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await action();
      if (typeof result !== 'boolean') setStatus(result);
      setError(false);
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  const feed = status?.feed;
  return (
    <SettingsSection id="updates" title={t('Updates', 'Cập nhật')} description={t('Check a local preview channel. Your installed build stays the same.',
      'Kiểm tra kênh xem trước cục bộ. Bản đang dùng sẽ không thay đổi.')}>
      {error && <p role="alert" className="p-4 text-sm md:px-5">{t('Unable to complete this action.', 'Không thể hoàn tất thao tác.')}</p>}
      <Setting icon={PackageCheck} label={<span role="status">{feed ? <>{phases[language][feed.phase]} · <code>{feed.revision.slice(0, 12)}</code></>
        : status ? t('No local build report for this channel.', 'Chưa có báo cáo cục bộ cho kênh này.') : t('Not checked yet', 'Chưa kiểm tra')}</span>}
        hint={feed && <><DateText value={Date.parse(feed.updatedAt)} clock="minutes" /> · {t('Last verified build', 'Bản đã xác minh gần nhất')} {feed.lastGood?.slice(0, 12) ?? '–'}</>}>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void apply(() => bridge!.getStatus())}><RefreshCw aria-hidden="true" />{t('Check now', 'Kiểm tra ngay')}</Button>
      </Setting>
      {status && <>
        <Setting icon={TimerReset} label={t('Check automatically while open', 'Tự kiểm tra khi mở ứng dụng')}>
          <Switch aria-label={t('Check automatically while open', 'Tự kiểm tra khi mở ứng dụng')} disabled={busy} checked={status.automatic}
            onCheckedChange={(value) => void apply(() => bridge!.preferences(status.channel, value))} />
        </Setting>
        <Setting icon={GitBranch} label={<span id="check-channel">{t('Check channel', 'Kênh kiểm tra')}</span>}>
          <Select disabled={busy} value={status.channel} onValueChange={value => void apply(() => bridge!.preferences(value as Channel, status.automatic))}>
            <SelectTrigger aria-labelledby="check-channel" className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="stable">Stable</SelectItem><SelectItem value="nightly">Nightly</SelectItem></SelectContent>
          </Select>
        </Setting>
        <Setting icon={RotateCw} label={t('Current build', 'Bản hiện tại')} hint={backup ? <span role="status">{t('Backup created', 'Đã sao lưu')} · {backup}</span>
          : t('Migration compatibility is unverified. Rollback requires a verified compatible build. The demo pin is unchanged.',
            'Chưa xác minh khả năng chuyển dữ liệu. Cần bản tương thích đã xác minh để khôi phục. Bản ghim demo không đổi.')}>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void apply(async () => {
            setBackup(undefined);
            const result = await api<{name: string}>('/api/backups', { method: 'POST' });
            setBackup(result.name);
            return true;
          })}>{t('Create backup', 'Sao lưu')}</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void apply(() => bridge!.restart())}>{t('Restart current build', 'Khởi động lại bản hiện tại')}</Button>
        </Setting>
      </>}
    </SettingsSection>
  );
}
