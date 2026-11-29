/** App-relative workbook URLs; `ws` is the workspace segment from the URL. */
export function sheetsHref(locale: string, ws: string) {
  const base = `/${locale}/${encodeURIComponent(ws)}`;
  return {
    base,
    create: `${base}/new`,
    item: (id: string) => `${base}/${encodeURIComponent(id)}`,
    page: (cursor: string) => `${base}?cursor=${encodeURIComponent(cursor)}`,
  };
}
