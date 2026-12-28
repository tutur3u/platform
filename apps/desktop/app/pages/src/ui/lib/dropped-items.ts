import { hiddenFile, skippedFolder } from '../../mind/passed-over';

/** Of one folder that was dropped in a browser, as many files as Lumen reads from a connected one. */
export const FOLDER_MOST = 5_000;
const DEEPEST = 24;

export interface GroupFile { /** Absent when the browser could not open it. */ file?: File; /** With the folder in front, as "Harbour/Minutes/one.md". */ path?: string }
/** `name` is absent for files that were dropped without a folder. */
export interface Group { name?: string; files: GroupFile[]; /** Files that did not fit any more. */ over: number }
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
  const queue = [{ folder, path: folder.name, depth: 0 }];
  for (let at = queue.shift(); at; at = queue.shift()) {
    const reader = at.folder.createReader();
    for (;;) {
      // It gives about a hundred at a time. A folder that cannot be opened gives none.
      const some = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
      if (!some.length) break;
      for (const entry of some) {
        const path = `${at.path}/${entry.name}`;
        if (entry.isDirectory) {
          if (!skippedFolder(entry.name) && at.depth < DEEPEST) queue.push({ folder: entry as FileSystemDirectoryEntry, path, depth: at.depth + 1 });
        } else if (!hiddenFile(entry.name)) {
          if (group.files.length >= FOLDER_MOST) group.over += 1;
          else group.files.push({ path, file: await new Promise<File | undefined>((resolve) => (entry as FileSystemFileEntry).file(resolve, () => resolve(undefined))) });
        }
      }
    }
  }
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
