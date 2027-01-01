import { onLockNews } from '../lock/state.ts';
import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import {
  type EngineNow,
  observeProjects,
  open,
  readLimited,
} from '../engine/calls.ts';
import { LUMEN_WORKS } from '../../shared/works-alone.ts';
import { admitsNativeService, readMetadata } from '../engine/contract.ts';
import type { Refusal } from './engine.ts';

export const refusals = {
  'data-missing-or-damaged': {
    en: 'Lumen couldn’t open your data. Files are missing or damaged. Keep the files and check your backup.',
    vi: 'Lumen không mở được dữ liệu vì tệp bị thiếu hoặc hỏng. Hãy giữ lại các tệp và kiểm tra bản sao lưu.',
  },
  'no-earlier-records': {
    en: 'Lumen found no earlier records to recover. Keep both lumen.db and lumen.db-wal for recovery.',
    vi: 'Lumen không tìm thấy bản ghi trước đó để khôi phục. Hãy giữ cả lumen.db và lumen.db-wal để khôi phục dữ liệu.',
  },
  'copy-failed': {
    en: 'Lumen couldn’t make a safety copy. Check free space and folder permissions before reopening Tuturuuu.',
    vi: 'Lumen không thể tạo bản sao an toàn. Hãy kiểm tra dung lượng trống và quyền truy cập thư mục trước khi mở lại Tuturuuu.',
  },
} satisfies Record<
  Exclude<Refusal, 'folder-is-a-link'>,
  Record<'en' | 'vi', string>
>;

export type Notice = 'copy_kept' | keyof typeof refusals;
export type Reveal = () => string | null;
export type Tell = (
  notice: Notice,
  copies: Reveal[],
  current: () => boolean,
  ended?: AbortSignal
) => boolean | Promise<boolean>;

const project = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const dated = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[a-zA-Z0-9]{6}$/;

// Only reveal an exact pair under the service's own data directory. Never
// infer the affected project from the last request or scan older backups.
export function recoveryCopies(home: string, entries: unknown): Reveal[] {
  if (!Array.isArray(entries)) return [];
  const copies = new Map<string, Reveal>();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const { projectId, copyId } = entry;
    if (
      projectId !== null &&
      (typeof projectId !== 'string' || !project.test(projectId))
    )
      continue;
    if (typeof copyId !== 'string' || !dated.test(copyId)) continue;
    const root = projectId === null ? home : join(home, 'projects', projectId);
    const parent = join(root, 'crash-copies');
    const path = join(parent, copyId);
    const inspect = () => {
      if (realpathSync(path) !== path) return null;
      const ids = [];
      for (const file of [
        parent,
        path,
        join(path, 'lumen.db'),
        join(path, 'lumen.db-wal'),
      ]) {
        const stat = lstatSync(file, { bigint: true });
        if (
          file === path || file === parent
            ? !stat.isDirectory()
            : !stat.isFile() || stat.nlink !== 1n
        )
          return null;
        if (
          process.getuid &&
          (Number(stat.uid) !== process.getuid() || (stat.mode & 0o077n) !== 0n)
        )
          return null;
        ids.push(
          [stat.dev, stat.ino, file === parent ? 0 : stat.ctimeNs].join('/')
        );
      }
      return ids.join(',');
    };
    try {
      const original = inspect();
      if (original)
        copies.set(path, () => {
          try {
            return original === inspect() ? path : null;
          } catch {
            return null;
          }
        });
    } catch {
      /* A missing copy must not suppress the warning. */
    }
  }
  return [...copies.values()];
}

export function watchRecovery(
  engine: EngineNow,
  home: string,
  offline: boolean,
  current: () => boolean,
  tell: Tell,
  ended: AbortSignal,
  startup?: { recoveries?: unknown }
) {
  let known = startup;
  let shown = false;
  let busy = false;
  let pending = false;
  async function check() {
    if (shown || ended.aborted || !current()) return;
    pending = true;
    if (busy) return;
    busy = true;
    try {
      while (pending && !shown && !ended.aborted && current()) {
        pending = false;
        try {
          if (!known) {
            const response = await open(
              engine,
              { method: 'GET', path: '/api/meta' },
              null,
              128,
              AbortSignal.any([ended, AbortSignal.timeout(3000)])
            );
            const meta = readMetadata(await readLimited(response, 64 * 1024));
            if (
              response.status !== 200 ||
              !admitsNativeService(meta, offline, LUMEN_WORKS) ||
              typeof meta.dataDir !== 'string' ||
              realpathSync(meta.dataDir) !== home ||
              meta.recovery !== 'copy_kept'
            )
              continue;
            known = { recoveries: meta.recoveries };
          }
          if (current() && !ended.aborted)
            shown = await tell(
              'copy_kept',
              recoveryCopies(home, known.recoveries),
              current,
              ended
            );
        } catch {
          /* A failed notice check never replays the project request. */
        }
      }
    } finally {
      busy = false;
    }
  }
  const off = onLockNews(() => {
    if (current()) void check();
  });
  ended.addEventListener('abort', off, { once: true });
  observeProjects(engine, () => void check());
  if (known) void check();
}
