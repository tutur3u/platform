/** Website URLs inside the Wiki; `ws` is the workspace segment of the URL. */
export function siteHref(ws: string) {
  const base = `/${encodeURIComponent(ws)}/-/site`;
  return {
    base,
    page: (entryId: string) => `${base}/${encodeURIComponent(entryId)}`,
  };
}
