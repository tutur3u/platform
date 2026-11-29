/** App-relative deck URLs; `ws` is the workspace segment from the URL. */
export function slidesHref(locale: string, ws: string) {
  const base = `/${locale}/${encodeURIComponent(ws)}`;
  const item = (id: string) => `${base}/${encodeURIComponent(id)}`;
  return {
    base,
    create: `${base}/new`,
    item,
    present: (id: string) => `${item(id)}/present`,
    page: (cursor: string) => `${base}?cursor=${encodeURIComponent(cursor)}`,
  };
}

/** 1-based `?slide=` to a zero-based index; anything else opens slide 1. */
export function initialSlideIndex(slide: string | string[] | undefined) {
  const position = typeof slide === 'string' ? Number(slide) : Number.NaN;
  return Number.isSafeInteger(position) && position > 0 ? position - 1 : 0;
}
