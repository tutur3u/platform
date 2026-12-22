import { api } from '../../api';
import { useQuery } from '@tanstack/react-query';
import { metaQuery } from '../../queries';
import { LumenLogo } from '../../components/lumen-logo';
import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n';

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

export function UpdatesView({ embedded = false }: { embedded?: boolean } = {}) {
  const meta = useQuery(metaQuery);
  const Container = embedded ? 'section' : 'main';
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
  const button = 'rounded-lg border px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50';
  return (
    <Container className={embedded ? 'space-y-4' : 'mx-auto max-w-2xl space-y-6 p-6'}>
      <header className="space-y-2">
        <div className="flex items-center gap-3 rounded-xl border bg-card p-4">
          <LumenLogo />
          <strong>Lumen Preview</strong>
          <span className="ml-auto text-sm text-muted-foreground">{meta.data?.version}</span>
        </div>
        {!embedded && <h1 className="text-2xl font-semibold">{t('Updates', 'Cập nhật')}</h1>}
        <p className="text-sm text-muted-foreground">{t('Check a local preview channel. Your installed build stays the same.',
          'Kiểm tra kênh xem trước cục bộ. Bản đang dùng sẽ không thay đổi.')}</p>
      </header>
      {!bridge && <p>{t('Open the desktop app to check local builds.', 'Mở ứng dụng máy tính để kiểm tra bản cục bộ.')}</p>}
      {bridge && !status && !error && <p role="status">{t('Reading local status…', 'Đang đọc trạng thái…')}</p>}
      {error && <p role="alert" className="flex flex-wrap items-center gap-3">{t('Unable to complete this action.', 'Không thể hoàn tất thao tác.')}
        {bridge && !status && <button type="button" className={button} disabled={busy} onClick={() => void apply(() => bridge.getStatus())}>{t('Retry', 'Thử lại')}</button>}
      </p>}
      {bridge && status && <fieldset disabled={busy} className="space-y-5 rounded-xl border p-5">
        <label className="flex items-center justify-between gap-3">
          {t('Check channel', 'Kênh kiểm tra')}
          <select className={button} value={status.channel} onChange={event => {
            const channel = event.currentTarget.value === 'stable' ? 'stable' : 'nightly';
            void apply(() => bridge.preferences(channel, status.automatic));
          }}>
            <option value="stable">Stable</option><option value="nightly">Nightly</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={status.automatic} onChange={() => void apply(() => bridge.preferences(status.channel, !status.automatic))} />
          {t('Check automatically while open', 'Tự kiểm tra khi mở ứng dụng')}
        </label>
        <div role="status" className="space-y-2 border-t pt-4 text-sm">
          {feed ? <>
            <p className="font-semibold">{phases[language][feed.phase]} · <code>{feed.revision.slice(0, 12)}</code></p>
            <time dateTime={feed.updatedAt}>{new Date(feed.updatedAt).toLocaleString(language)}</time>
            <p>{t('Last verified build', 'Bản đã xác minh gần nhất')} · {feed.lastGood?.slice(0, 12) ?? '—'}</p>
          </> : <p>{t('No local build report for this channel.', 'Chưa có báo cáo cục bộ cho kênh này.')}</p>}
          <p className="text-muted-foreground">{t('Migration compatibility is unverified. Rollback requires a verified compatible build. The demo pin is unchanged.',
            'Chưa xác minh khả năng chuyển dữ liệu. Cần bản tương thích đã xác minh để khôi phục. Bản ghim demo không đổi.')}</p>
        </div>
        {backup && <p role="status">{t('Backup created', 'Đã sao lưu')} · {backup}</p>}
        <div className="flex flex-wrap gap-2">
          <button className={button} onClick={() => void apply(() => bridge.getStatus())}>{t('Check now', 'Kiểm tra ngay')}</button>
          <button className={button} onClick={() => void apply(() => bridge.restart())}>{t('Restart current build', 'Khởi động lại bản hiện tại')}</button>
          <button className={button} onClick={() => void apply(async () => {
            setBackup(undefined);
            const result = await api<{name: string}>('/api/backups', { method: 'POST' });
            setBackup(result.name);
            return true;
          })}>{t('Create backup', 'Sao lưu')}</button>
          <a href="#/changelog" className={button}>{t('Changelog', 'Lịch sử thay đổi')}</a>
        </div>
      </fieldset>}
    </Container>
  );
}
