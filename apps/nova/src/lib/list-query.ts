const MAX_PAGE = 100_000;
const MAX_PAGE_SIZE = 100;

export type ListSearchParam = string | string[] | undefined;

/** A repeated URL parameter uses its first value. */
export function firstParam(value: ListSearchParam) {
  return Array.isArray(value) ? value[0] : value;
}

function positiveInteger(
  value: string | undefined,
  fallback: number,
  max: number
) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? Math.min(parsed, max)
    : fallback;
}

/** The page and page size a list URL asks for, within bounds. */
export function parseListPage(params: {
  page?: ListSearchParam;
  pageSize?: ListSearchParam;
}) {
  return {
    page: positiveInteger(firstParam(params.page), 1, MAX_PAGE),
    pageSize: positiveInteger(firstParam(params.pageSize), 10, MAX_PAGE_SIZE),
  };
}

/** PostgREST: the requested offset is past the last row. */
export function isPastLastRow(error: { code?: string } | null) {
  return error?.code === 'PGRST103';
}
