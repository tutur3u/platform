import type { Database } from 'bun:sqlite';
import { lstatSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { LumenError } from '../errors';
import { databasePath, systemFile } from '../paths';
import { readSetting } from './store';

/** The projects whose database was there once. */
const BEGUN = 'projects.begun';
const MAIN = 'database_missing';
const PROJECT = 'project_database_missing';
/** What Lumen ends with when its database is lost, so that the window of the Mac app can say so without reading a log. */
export const DATABASE_MISSING_EXIT = 74;

const size = (path: string) => statSync(path, { throwIfNoEntry: false })?.size ?? 0;
/** A folder that is there and cannot be read is not an empty one. */
const names = (folder: string) => {
  try { return readdirSync(folder); } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code!)) return [];
    throw error;
  }
};

/** What only gets into a data folder once there is a database. `logs.db` can come before it, in an upgrade. */
export const usedBefore = (home: string) => ['session-token', 'key-generations.json', 'lumen.pid', 'secrets.json'].some((name) => lstatSync(join(home, name), { throwIfNoEntry: false }))
  || ([['projects', /^[0-9a-f-]{36}$/], ['raw', /^[0-9a-f]{64}$/], ['backups', /\.db$/], ['uploads', /\.zip$/], ['voice', /\.(?:kept|sound)$/]] as const)
    .some(([folder, name]) => names(join(home, folder)).some((item) => name.test(item)))
  || size(`${databasePath(home)}-wal`) > 0;

/**
 * Before Lumen opens its data. Without this a folder that lost its database, as after half a restore, gets a new empty one,
 * and it looks as if nothing had ever been written. A folder that nobody has used yet still begins.
 */
export function refuseMissing(home: string) {
  if (lstatSync(join(home, '.restore-pending'), { throwIfNoEntry: false }) || (!size(databasePath(home)) && usedBefore(home))) throw new LumenError(MAIN, 409, databasePath(home));
}

function begun(db: Database): string[] {
  try {
    const saved: unknown = JSON.parse(readSetting(db, BEGUN) ?? '[]');
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
  } catch { return []; }
}

/** Notes in the database of the first project which others have theirs, so that one that goes missing is noticed. */
export function noteDatabases(first: Database, home: string, ids: string[]) {
  const found = () => {
    const known = begun(first);
    return [known, ids.filter((id) => !known.includes(id) && size(databasePath(join(home, 'projects', id))))] as const;
  };
  try {
    if (!found()[1].length) return;
    first.transaction(() => first.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`setting.${BEGUN}`, JSON.stringify(found().flat()))).immediate();
  } catch { /* On a full disk the project still opens. The next start tries again. */ }
}

/** What a stop leaves while the database of a new project is made. */
const beginning = (folder: string, name: string) => /^lumen\.db-(?:shm|journal)$/.test(name) || /^lumen\.db(?:-wal)?$/.test(name) && !size(join(folder, name));

/** The same for one project, before it is opened. One that was made and never opened has no database yet, and nothing else. */
export function refuseMissingProject(first: Database, folder: string) {
  if (size(databasePath(folder))) return;
  if (begun(first).includes(basename(folder)) || !names(folder).every((name) => systemFile(name) || beginning(folder, name))) throw new LumenError(PROJECT, 409, databasePath(folder));
}

export function missingExit(error: unknown) {
  if (!(error instanceof LumenError)) return 1;
  if (error.code === 'recovery_no_records') return 75;
  if (error.code === 'recovery_copy_failed') return 76;
  return error.code === MAIN ? DATABASE_MISSING_EXIT : 1;
}

export const dataExit = (code: number | null): code is 74 | 75 | 76 => code === DATABASE_MISSING_EXIT || code === 75 || code === 76;

/** For the command line, which has no language of its own. The window of the Mac app says the same, in desktop/main.cjs. */
export function missingWords(error: LumenError) {
  if (error.code !== MAIN && error.code !== PROJECT) return undefined;
  const of = error.code === MAIN ? ['Lumen’s database', 'cơ sở dữ liệu của Lumen'] : ['The database of this project', 'cơ sở dữ liệu của dự án này'];
  const anew = error.code === MAIN ? [' To begin anew on purpose, move the whole folder away first.', ' Nếu muốn bắt đầu lại từ đầu, trước hết hãy chuyển cả thư mục đi nơi khác.'] : ['', ''];
  return `${of[0]} is missing or empty: ${error.detail}\nNothing was opened or changed. If you still have the very same file, put it back and leave lumen.db-wal and lumen.db-shm where they are. To use any older copy, from the folder “backups” beside it or from anywhere else, first move lumen.db-wal and lumen.db-shm out of this folder if they are there. Don’t delete them, they can hold the last saves. Then put the older copy here and name it lumen.db.${anew[0]}\n`
    + `Không tìm thấy ${of[1]}, hoặc tệp trống: ${error.detail}\nChưa có gì được mở hay thay đổi. Nếu vẫn còn đúng tệp đó, hãy đưa tệp về chỗ cũ và để nguyên lumen.db-wal và lumen.db-shm. Nếu muốn dùng một bản cũ hơn, trong thư mục “backups” bên cạnh hay từ nơi khác, trước hết hãy chuyển lumen.db-wal và lumen.db-shm ra khỏi thư mục này nếu có. Đừng xóa chúng, vì chúng có thể chứa những lần lưu cuối. Sau đó hãy đặt bản cũ hơn vào đây với tên lumen.db.${anew[1]}`;
}
