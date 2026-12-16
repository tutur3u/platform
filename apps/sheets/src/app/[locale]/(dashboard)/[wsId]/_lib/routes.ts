/** App-relative workbook URLs; `ws` is the workspace segment from the URL. */
export function sheetsHref(ws: string) {
  const base = `/${encodeURIComponent(ws)}`;
  return {
    base,
    create: `${base}/new`,
    item: (id: string) => `${base}/${encodeURIComponent(id)}`,
    page: (cursor: string) => `${base}?cursor=${encodeURIComponent(cursor)}`,
  };
}
