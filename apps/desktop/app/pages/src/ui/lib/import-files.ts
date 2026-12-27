export const MAX_FILES = 50;

/** At most MAX_FILES files, also from inside folders. `more` is called when some stayed out. */
export async function droppedFiles(transfer: DataTransfer, more?: () => void) {
  const files = [...transfer.files].slice(0, MAX_FILES);
  const entries = [...transfer.items].flatMap((item) => {
    const entry = item.webkitGetAsEntry?.();
    return entry ? [entry] : [];
  });
  if (!entries.some((entry) => entry.isDirectory)) {
    if (transfer.files.length > MAX_FILES) more?.();
    return files;
  }
  let left = false;
  const output: File[] = [];
  async function collect(entry: FileSystemEntry, depth: number) {
    if (depth > 10 || output.length >= MAX_FILES) { left = true; return; }
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      output.push(file);
      return;
    }
    if (!entry.isDirectory) return;
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const group = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!group.length) break;
      if (output.length >= MAX_FILES) { left = true; break; }
      for (const child of group) await collect(child, depth + 1);
    }
  }
  for (const entry of entries) await collect(entry, 0);
  if (left) more?.();
  return output;
}

export const limitedFiles = (files: ArrayLike<File>) => Array.from(files).slice(0, MAX_FILES);

export async function fileBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return bytes.toBase64();
}
