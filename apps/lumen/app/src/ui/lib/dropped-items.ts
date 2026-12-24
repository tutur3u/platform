import { isCode } from '../../data/code-types';
import { IGNORE_LIMITS } from '../../mind/gitignore';
import { ownCode } from '../../mind/own-code';
import { hiddenFile, isProject, skippedFolder } from '../../mind/passed-over';

/** Of one folder that was dropped in a browser, as many files as Lumen reads from a connected one. */
export const FOLDER_MOST = 5_000;
const DEEPEST = 24;

export interface GroupFile { /** Absent when the browser could not open it. */ file?: File; /** With the folder in front, as "Harbour/Minutes/one.md". */ path?: string }
/** `name` is absent for files that were dropped without a folder. */
export interface Group { name?: string; files: GroupFile[]; /** Files that did not fit any more. */ over: number; /** Its files with code. They are not among `files`: the person is asked about them first. */ code?: { files: GroupFile[]; over: number };
  /** Files with code that programs made or a .gitignore leaves out, and every .gitignore that is too long to follow. */ made?: number; unfollowed?: number }
export interface Dropped { /** Folders and zips Lumen can connect, because the desktop app knows where they are. */ paths: string[]; groups: Group[] }

/** Single files, and apart from them the folders and zips, which are sources. */
export function splitDropped({ paths, groups }: Dropped): { files: File[]; sources?: Dropped } {
  const single = groups.flatMap(({ name, files }) => name ? [] : files.flatMap(({ file }) => file ? [file] : []));
  const zips = single.filter(({ name }) => isZip(name));
  const folders = groups.filter(({ name }) => name);
  return { files: single.filter((file) => !zips.includes(file)),
    ...(paths.length || folders.length || zips.length ? { sources: { paths, groups: [...folders, ...(zips.length ? [{ files: zips.map((file) => ({ file })), over: 0 }] : [])] } } : {}) };
}

interface FilesBridge { path(file: File): string }
/** The desktop app says where a dropped folder is. A browser never does. */
const pathOf = (file: File | null) => (file && (globalThis as { lumenFiles?: FilesBridge }).lumenFiles?.path(file)) || '';
const isZip = (name: string) => /\.zip$/i.test(name);

const things = (transfer: DataTransfer) => [...transfer.items].flatMap((item) => {
  if (item.kind !== 'file') return [];
  const entry = item.webkitGetAsEntry?.() ?? null;
  const file = item.getAsFile();
  return entry || file ? [{ entry, file }] : [];
});

/** Whether a folder or a zip is among what is dropped. Those are sources, not single files. */
export const hasSources = (transfer: DataTransfer) => things(transfer).some(({ entry, file }) => entry?.isDirectory || isZip(file?.name ?? entry?.name ?? ''));

async function walk(folder: FileSystemDirectoryEntry): Promise<Group> {
  const group: Group = { name: folder.name, files: [], over: 0 };
  const open = (entry: FileSystemEntry) => new Promise<File | undefined>((resolve) => (entry as FileSystemFileEntry).file(resolve, () => resolve(undefined)));
  const code = new Map<string, FileSystemEntry>(), projects = new Set<string>(), lists = new Map<string, string | null>();
  let letters = 0;
  const queue: { folder: FileSystemDirectoryEntry; path: string; depth: number }[] = [{ folder, path: folder.name, depth: 0 }];
  for (let at = queue.shift(); at; at = queue.shift()) {
    const reader = at.folder.createReader();
    const inside: FileSystemEntry[] = [];
    for (;;) {
      // It gives about a hundred at a time. A folder that cannot be opened gives none.
      const some = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
      if (!some.length) break;
      inside.push(...some);
    }
    if (isProject(inside.map((entry) => entry.name))) projects.add(at.path);
    for (const entry of inside) {
      const path = `${at.path}/${entry.name}`;
      if (entry.isDirectory) {
        if (!skippedFolder(entry.name) && at.depth < DEEPEST) queue.push({ folder: entry as FileSystemDirectoryEntry, path, depth: at.depth + 1 });
      } else if (entry.name === '.gitignore') {
        const file = await open(entry);
        const long = lists.size >= IGNORE_LIMITS.files || letters > IGNORE_LIMITS.all || (file?.size ?? 0) > IGNORE_LIMITS.bytes;
        // One that cannot be opened leaves nothing out.
        const text = long ? null : await file?.text().catch(() => '') ?? '';
        letters += text?.length ?? 0;
        lists.set(at.path, text);
      } else if (hiddenFile(entry.name)) continue;
      else if (isCode(entry.name)) code.set(path, entry);
      else if (group.files.length >= FOLDER_MOST) group.over += 1;
      else group.files.push({ path, file: await open(entry) });
    }
  }
  const { paths, made, ignored, unfollowed } = await ownCode([...code.keys()], { projects, lists });
  // Nobody sees what lies deep in a folder, so its code waits for a yes. One file that was dropped by itself was chosen.
  const files: GroupFile[] = [];
  for (const path of paths.slice(0, Math.max(0, FOLDER_MOST - group.files.length))) files.push({ path, file: await open(code.get(path)!) });
  const over = paths.length - files.length;
  if (files.length) group.code = { files, over }; else group.over += over;
  if (made.files + ignored.files) group.made = made.files + ignored.files;
  if (unfollowed.length) group.unfollowed = unfollowed.length;
  return group;
}

/** Everything that was dropped. What a browser hands over is gone after the event, so it is taken before anything waits. */
export async function droppedItems(transfer: DataTransfer): Promise<Dropped> {
  const all = things(transfer);
  const paths: string[] = [];
  const single: GroupFile[] = [];
  const folders: FileSystemDirectoryEntry[] = [];
  for (const { entry, file } of all) {
    const path = entry?.isDirectory || isZip(file?.name ?? '') ? pathOf(file) : '';
    if (path) paths.push(path);
    else if (entry?.isDirectory) folders.push(entry as FileSystemDirectoryEntry);
    else if (file) single.push({ file });
  }
  const groups: Group[] = single.length ? [{ files: single, over: 0 }] : [];
  for (const folder of folders) groups.push(await walk(folder));
  return { paths, groups };
}
