/** A folder or a file in the order in which it is shown: the files of a folder first, then the folders in it. */
export interface TreeRow<T> { path: string; name: string; depth: number; file?: T; /** Files in this folder and below it. */ count: number }

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const plainText = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
export const extensionOf = (path: string) => /\.([^./]+)$/.exec(path)?.[1]!.toLowerCase() ?? '';
export const foldersOf = (path: string) => path.split('/').slice(0, -1).map((_, at, parts) => parts.slice(0, at + 1).join('/'));

/** Every folder and file. A single folder around all of them says nothing, so it has no row. */
export function treeOf<T extends { path: string }>(files: readonly T[]): TreeRow<T>[] {
  const rows: TreeRow<T>[] = [];
  const walk = (inside: readonly T[], folder: string, depth: number): void => {
    const start = folder ? folder.length + 1 : 0;
    const here: T[] = [];
    const below = new Map<string, T[]>();
    for (const file of inside) {
      const end = file.path.indexOf('/', start);
      if (end < 0) { here.push(file); continue; }
      const name = file.path.slice(start, end);
      const known = below.get(name);
      if (known) known.push(file);
      else below.set(name, [file]);
    }
    if (depth === 0 && !here.length && below.size === 1) {
      const [[name, all]] = [...below] as [[string, T[]]];
      return walk(all, folder ? `${folder}/${name}` : name, 0);
    }
    for (const file of here.sort((a, b) => order.compare(a.path, b.path))) rows.push({ path: file.path, name: file.path.slice(start), depth, file, count: 1 });
    for (const [name, all] of [...below].sort(([a], [b]) => order.compare(a, b))) {
      const path = folder ? `${folder}/${name}` : name;
      rows.push({ path, name, depth, count: all.length });
      walk(all, path, depth + 1);
    }
  };
  walk(files, '', 0);
  return rows;
}

/** What is left of it for the words and the type somebody looks for. Each word may stand anywhere in the path, with or without its accents. */
export function filesFor<T extends { path: string }>(files: readonly T[], words: string, type?: string) {
  const wanted = plainText(words).split(/\s+/).filter(Boolean);
  return files.filter(({ path }) => (!type || extensionOf(path) === type) && (!wanted.length || wanted.every((word) => plainText(path).includes(word))));
}

/** Without what lies in a folder that is not open. */
export const openRows = <T>(rows: readonly TreeRow<T>[], open: ReadonlySet<string>) => {
  const tops = new Set(rows.filter(({ file }) => !file).map(({ path }) => path));
  return rows.filter(({ path }) => foldersOf(path).every((folder) => !tops.has(folder) || open.has(folder)));
};
