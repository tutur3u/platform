import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MenuItemConstructorOptions } from 'electron';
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

export function overdue(root: string, now: number) {
  try {
    directory(root);
    const file = join(root, 'checked.json');
    const last = lstatSync(file, { throwIfNoEntry: false })
      ? read(file)
      : lstatSync(join(root, 'switches.json')).mtimeMs;
    return typeof last !== 'number' || last > now || now - last >= 3 * 86400000;
  } catch {
    return true;
  }
}

export function items(
  root: string,
  vi: boolean,
  error: boolean,
  change: (settings: Switches) => void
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
  const submenu = [
    toggle('autoDownload', vi ? 'Tự động tải xuống' : 'Download automatically'),
    toggle('autoStage', vi ? 'Tự động chuẩn bị' : 'Prepare automatically'),
    toggle(
      'autoInstall',
      vi ? 'Cài đặt và khởi động lại khi rảnh' : 'Install and restart when idle'
    ),
    toggle('prompt', vi ? 'Hỏi trước khi cài đặt' : 'Ask before installing'),
  ];
  if (
    error ||
    (Object.values(prefs).some(Boolean) && overdue(root, Date.now()))
  ) {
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
