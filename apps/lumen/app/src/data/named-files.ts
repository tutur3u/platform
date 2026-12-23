const RAW_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

/** Those of the imported files that no text names. The texts are read once, however many files there are. */
export function unnamedFiles(files: Iterable<string>, texts: () => Iterable<{ data: string }>) {
  const unnamed = new Set(files);
  if (!unnamed.size) return unnamed;
  // Lumen makes every id in this form. One that is not is looked for by itself, so no file is lost to an unknown id.
  const others = [...unnamed].filter((id) => RAW_ID.exec(id)?.[0] !== id);
  const ids = new RegExp(RAW_ID, 'g');
  for (const { data } of texts()) {
    ids.lastIndex = 0;
    for (let found = ids.exec(data); found; found = ids.exec(data)) {
      unnamed.delete(found[0]);
      ids.lastIndex = found.index + 1;
    }
    for (const id of others) if (data.includes(id)) unnamed.delete(id);
  }
  return unnamed;
}
