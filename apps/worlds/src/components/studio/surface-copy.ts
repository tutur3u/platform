import {
  getWorldsMessages,
  type WorldsLocale,
  type WorldsMessages,
} from '../../i18n/messages.ts';
import type { StudioSaveState } from './studio-state.ts';

export type SurfaceLocale = WorldsLocale;

/** Studio surface strings; `messages/{en,vi}.json` (`studio.surface`) owns them. */
export type StudioCopy = WorldsMessages['studio']['surface'];

export const studioCopy: Readonly<Record<SurfaceLocale, Readonly<StudioCopy>>> =
  {
    en: getWorldsMessages('en').studio.surface,
    vi: getWorldsMessages('vi').studio.surface,
  };

export function resolveStudioCopy(
  locale: SurfaceLocale,
  overrides?: Partial<StudioCopy>
): StudioCopy {
  return { ...studioCopy[locale], ...overrides };
}

/** Replaces `{name}` tokens; unknown tokens stay visible. */
export function fill(
  template: string,
  values: Record<string, string | number>
): string {
  return template.replace(/\{(\w+)\}/g, (token, name: string) =>
    name in values ? String(values[name]) : token
  );
}

const saveMessages = {
  saved: 'saved',
  invalid: 'invalidDraft',
  unavailable: 'saveFailed',
  forbidden: 'saveForbidden',
} as const satisfies Partial<Record<StudioSaveState['kind'], keyof StudioCopy>>;

/** The copy key describing a settled save, or null while idle or pending. */
export function saveMessageKey(state: StudioSaveState) {
  return state.kind in saveMessages
    ? saveMessages[state.kind as keyof typeof saveMessages]
    : null;
}
