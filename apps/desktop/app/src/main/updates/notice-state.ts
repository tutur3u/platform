import type { NoticeState } from '../../shared/update-notice.ts';
import type { UpdateNews, UpdateStep } from '../../shared/updates.ts';
import type { UpdateBadge } from './badge.ts';
import {
  UPDATE_FAULTS,
  updatesEn,
  updatesVi,
} from '../../shared/updates-text.ts';
import { type Stay, stayedText } from '../../shared/update-stays.ts';
import { shownVersion } from '../../shared/version.ts';

const en = {
  label: 'App update',
  available: 'Version {version} is available',
  loading: 'Downloading version {version}',
  preparing: 'Preparing version {version}',
  ready: 'Version {version} is ready',
  installing: 'Installing version {version}',
  download: 'Couldn’t download version {version}',
  prepare: 'Couldn’t prepare version {version}',
  install: 'Couldn’t install version {version}',
  putOff: 'Still ready. It will be tried again when you next quit.',
  settings: 'Update settings',
  restart: 'Restart to update',
  later: 'Later',
  hide: 'Hide',
  updated: 'Updated to {version}',
  news: 'What’s new',
  close: 'Close',
};
const vi: typeof en = {
  label: 'Cập nhật ứng dụng',
  available: 'Có phiên bản {version}',
  loading: 'Đang tải phiên bản {version}',
  preparing: 'Đang chuẩn bị phiên bản {version}',
  ready: 'Phiên bản {version} đã sẵn sàng',
  installing: 'Đang cài đặt phiên bản {version}',
  download: 'Không tải được phiên bản {version}',
  prepare: 'Không chuẩn bị được phiên bản {version}',
  install: 'Không cài đặt được phiên bản {version}',
  putOff: 'Vẫn sẵn sàng. Sẽ thử lại khi bạn thoát ứng dụng lần tới.',
  settings: 'Cài đặt cập nhật',
  restart: 'Khởi động lại để cập nhật',
  later: 'Để sau',
  hide: 'Ẩn',
  updated: 'Đã cập nhật lên {version}',
  news: 'Có gì mới',
  close: 'Đóng',
};
export const noticeLabel = (isVi: boolean) => (isVi ? vi : en).label;

/** The app has just become this version. */
export function updatedNotice(version: string, isVi: boolean): NoticeState {
  const words = isVi ? vi : en;
  return {
    language: isVi ? 'vi' : 'en',
    title: words.updated.replace('{version}', () => version),
    ...{ detail: '', share: null, isBusy: false },
    main: { act: 'news', label: words.news },
    later: words.close,
  };
}

const sizeOf = (bytes: number, isVi: boolean) =>
  new Intl.NumberFormat(isVi ? 'vi-VN' : 'en-GB', {
    style: 'unit',
    unit: 'megabyte',
    maximumFractionDigits: bytes < 10_000_000 ? 1 : 0,
  }).format(bytes / 1_000_000);

type Extra = {
  /** The driver waits for a yes. */
  canAccept: boolean;
  /** Why the restart did not go ahead. */
  stayed: Stay | null;
};

const mainOf = (
  { is, canRetry }: UpdateNews,
  { canAccept }: Extra,
  isVi: boolean
): NoticeState['main'] => {
  const common = isVi ? updatesVi : updatesEn;
  if (is === 'available' && canAccept)
    return { act: 'accept', label: common['appUpdates.accept'] };
  if (is === 'ready')
    return { act: 'install', label: (isVi ? vi : en).restart };
  if (is === 'failed' && canRetry)
    return { act: 'retry', label: common['appUpdates.retry'] };
  return null;
};

/** Null: there is no news that needs a notice. A check alone is never one. */
export function noticeOf(
  news: UpdateNews | null,
  isVi: boolean,
  extra: Extra
): NoticeState | null {
  if (!news?.available) return null;
  const { is, available, failed, progress, why } = news;
  if (is === 'idle' || is === 'checking' || is === 'none') return null;
  if (is === 'unoffered') return null;
  if (is === 'available' && !extra.canAccept) return null;
  const words = isVi ? vi : en;
  const at: UpdateStep | Exclude<typeof is, 'failed'> =
    is === 'failed' ? (failed ?? 'check') : is;
  if (at === 'check') return null;

  // Rounded down, so it never says 100 before everything is here.
  const share = progress?.total
    ? Math.floor((progress.done / progress.total) * 100)
    : null;
  let detail = '';
  if (share !== null) detail = `${share}%`;
  else if (progress) detail = sizeOf(progress.done, isVi);
  else if (is === 'loading' && news.size) detail = sizeOf(news.size, isVi);
  else if (why) detail = (isVi ? updatesVi : updatesEn)[UPDATE_FAULTS[why]];
  else if (is === 'ready' && extra.stayed)
    detail = stayedText(extra.stayed, isVi);
  else if (is === 'ready' && news.putOff) detail = words.putOff;

  const waits = is === 'available' || is === 'ready';
  return {
    language: isVi ? 'vi' : 'en',
    title: words[at].replace('{version}', () =>
      shownVersion({ version: available })
    ),
    ...{ detail, share },
    isBusy: is === 'loading' || is === 'preparing' || is === 'installing',
    main: mainOf(news, extra, isVi),
    later: is === 'installing' ? null : waits ? words.later : words.hide,
    more: words.settings,
  };
}

/** The round button. It is there for the same news as the notice. */
export function badgeOf(
  news: UpdateNews | null,
  isVi: boolean,
  canAccept: boolean
): UpdateBadge | null {
  // Without a yes to give, a version that is only known comes by itself.
  const state = noticeOf(news, isVi, { canAccept, stayed: null });
  if (!news || !state) return null;
  const { is } = news;
  const look =
    is === 'ready' || is === 'available' || is === 'failed' ? is : 'busy';
  const share = look === 'ready' ? 100 : state.share;
  // The share or, without one, the size, where either is known.
  const known = news.is === 'loading' && (state.share !== null || news.size);
  const said = known ? ` · ${state.detail}` : '';
  return { look, share, label: `${state.title}${said}` };
}
