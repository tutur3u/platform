import {
  getWorldsMessages,
  type WorldsLocale,
  type WorldsMessages,
} from '../../i18n/messages.ts';

export type SurfaceLocale = WorldsLocale;

/** Mind surface strings; `messages/{en,vi}.json` (`mind.surface`) owns them. */
export type MindCopy = WorldsMessages['mind']['surface'];

export const mindCopy: Readonly<Record<SurfaceLocale, Readonly<MindCopy>>> = {
  en: getWorldsMessages('en').mind.surface,
  vi: getWorldsMessages('vi').mind.surface,
};

export function resolveMindCopy(
  locale: SurfaceLocale,
  overrides?: Partial<MindCopy>
): MindCopy {
  return { ...mindCopy[locale], ...overrides };
}

export const labsHref = '/worlds/labs';

export function mindLibraryHref(wsId: string) {
  return `/worlds/mind/${encodeURIComponent(wsId)}`;
}

export function mindBoardHref(wsId: string, boardId: string) {
  return `${mindLibraryHref(wsId)}/boards/${encodeURIComponent(boardId)}`;
}

/** Opens Labs with this board preselected in the Mind import dialog. */
export function labsHandoffHref(wsId: string, boardId: string) {
  const search = new URLSearchParams({ mindWs: wsId, mindBoard: boardId });
  return `${labsHref}?${search}`;
}

export type MindBoardSummary = {
  id: string;
  title: string;
  description?: string | null;
  /** ISO timestamp of the last edit. */
  updatedAt?: string | null;
  nodeCount?: number;
  edgeCount?: number;
};

export function filterBoards(
  boards: readonly MindBoardSummary[],
  query: string
): MindBoardSummary[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...boards];
  return boards.filter((board) =>
    `${board.title}\n${board.description ?? ''}`
      .toLocaleLowerCase()
      .includes(needle)
  );
}

export function formatUpdatedAt(locale: SurfaceLocale, iso?: string | null) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(date);
}
