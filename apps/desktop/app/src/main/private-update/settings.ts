import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { BaseWindow, MenuItemConstructorOptions } from 'electron';
import { hasQuestion, isLocked, whileOpen } from '../lock/state.ts';
import { enrollIdentity } from './device.ts';
import { enrollmentMessage, type UpdateBlock } from './enrollment.ts';
import type { Switches } from './policy.ts';
import { directory, preferences, read } from './stage.ts';

export function save(
  root: string,
  name: 'switches' | 'checked',
  value: Switches | number
) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  directory(root);
  const file = join(root, name + '.json');
  if (lstatSync(file, { throwIfNoEntry: false })) read(file);
  const temp = join(root, '.' + randomUUID());
  writeFileSync(temp, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
  renameSync(temp, file);
}

export function checkStatus(root: string, now: number) {
  try {
    if (!lstatSync(root, { throwIfNoEntry: false })) return { overdue: true };
    directory(root);
    const file = join(root, 'checked.json');
    if (!lstatSync(file, { throwIfNoEntry: false })) {
      const first = lstatSync(join(root, 'switches.json'), {
        throwIfNoEntry: false,
      })?.mtimeMs;
      return {
        overdue:
          first === undefined || first > now || now - first >= 3 * 86400000,
      };
    }
    const last = read(file);
    if (
      typeof last === 'number' &&
      Number.isSafeInteger(last) &&
      last > 0 &&
      last <= now
    )
      return { last, overdue: now - last >= 3 * 86400000 };
  } catch {
    // An unreadable record cannot establish when the last check succeeded.
  }
  return { last: null, overdue: true };
}

export function overdue(root: string, now: number) {
  return checkStatus(root, now).overdue;
}

function checkLabel(last: number | null | undefined, vi: boolean) {
  if (last === undefined) return vi ? 'Chưa từng kiểm tra' : 'Never checked';
  if (last === null)
    return vi
      ? 'Không rõ lần kiểm tra thành công gần nhất'
      : 'Last successful check unknown';
  const time = new Date(last).toLocaleString(vi ? 'vi-VN' : 'en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return vi
    ? `Lần kiểm tra thành công gần nhất: ${time}`
    : `Last successful check: ${time}`;
}

export function items(
  root: string,
  vi: boolean,
  error: boolean,
  change: (settings: Switches) => void,
  enroll?: () => void,
  feedback?: string
): MenuItemConstructorOptions[] {
  const prefs = preferences(root);
  const toggle = (
    key: keyof Switches,
    label: string
  ): MenuItemConstructorOptions => ({
    type: 'checkbox',
    label,
    checked: prefs[key],
    click: ({ checked }) => change({ ...preferences(root), [key]: checked }),
  });
  const status = checkStatus(root, Date.now());
  const submenu = [
    toggle('autoDownload', vi ? 'Tự động tải xuống' : 'Download automatically'),
    toggle('autoStage', vi ? 'Tự động chuẩn bị' : 'Prepare automatically'),
    toggle(
      'autoInstall',
      vi ? 'Cài đặt và khởi động lại khi rảnh' : 'Install and restart when idle'
    ),
    toggle('prompt', vi ? 'Hỏi trước khi cài đặt' : 'Ask before installing'),
    { enabled: false, label: checkLabel(status.last, vi) },
  ];
  if (feedback) submenu.push({ enabled: false, label: feedback });
  if (enroll)
    submenu.push({
      label: vi ? 'Đăng ký máy Mac này…' : 'Enroll this Mac…',
      click: enroll,
    });
  if (error || (Object.values(prefs).some(Boolean) && status.overdue)) {
    submenu.unshift({
      enabled: false,
      label: error
        ? vi
          ? 'Không thể lưu cài đặt'
          : 'Couldn’t save settings'
        : vi
          ? 'Đã 3 ngày chưa kiểm tra được'
          : 'No successful check in three days',
    });
  }
  return [{ label: vi ? 'Cập nhật Canary' : 'Canary Updates', submenu }];
}

export async function explainEnrollment(
  window: BaseWindow,
  reason: UpdateBlock | 'busy' | 'startup',
  vi: boolean
) {
  if (window.isDestroyed() || isLocked() || hasQuestion()) return;
  const { dialog } = createRequire(import.meta.url)(
    'electron'
  ) as typeof import('electron');
  await whileOpen(async (signal) => {
    await dialog.showMessageBox(window, {
      signal,
      type: 'info',
      message: enrollmentMessage(reason, vi),
    });
  }, undefined);
}

// Enrollment is local. Only public values are displayed for independent
// verification. Neither consent nor enrollment changes the update switches.
export async function enrollDevice(
  window: BaseWindow,
  vi: boolean,
  current: () => boolean
) {
  try {
    if (isLocked() || hasQuestion() || !current()) return;
    const { dialog } = createRequire(import.meta.url)(
      'electron'
    ) as typeof import('electron');
    const consent = await whileOpen(async (signal) => {
      const answer = await dialog.showMessageBox(window, {
        type: 'question',
        defaultId: 0,
        cancelId: 0,
        signal,
        message: vi
          ? 'Đăng ký máy Mac này để nhận bản cập nhật Canary?'
          : 'Enroll this Mac for Canary updates?',
        detail: vi
          ? 'Ứng dụng sẽ tạo hoặc dùng lại hai khóa trong Chuỗi khóa đăng nhập để tải và giải mã bản cập nhật. Chỉ các khóa công khai được hiển thị. Bạn cần xác minh riêng để cấp quyền truy cập.'
          : 'The app will create or reuse two keys in your login Keychain to download and decrypt updates. Only public keys will be shown. Access requires separate verification.',
        buttons: vi ? ['Hủy', 'Đăng ký'] : ['Cancel', 'Enroll'],
      });
      return answer.response === 1;
    }, false);
    if (!consent || isLocked() || hasQuestion() || !current()) return;
    let detail: string;
    try {
      const { deployKey, recipient } = enrollIdentity();
      detail = deployKey + '\n\n' + recipient;
    } catch {
      detail = vi
        ? 'Không thể xác minh danh tính của máy Mac này. Hãy kiểm tra lại trước khi tiếp tục.'
        : 'Couldn’t verify this Mac’s identity. Check enrollment before continuing.';
    }
    if (!current() || hasQuestion()) return;
    await whileOpen(async (signal) => {
      await dialog.showMessageBox(window, {
        type: 'info',
        signal,
        message: vi
          ? 'Khóa công khai của máy Mac này'
          : 'This Mac’s public keys',
        detail,
        buttons: [vi ? 'Đóng' : 'Close'],
      });
    }, undefined);
  } catch {
    // A closed window or interrupted dialog cannot grant consent.
  }
}
