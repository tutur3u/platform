/** What the notice of a new version can do, one at a time. */
export const NOTICE_ACTS = [
  'accept',
  'retry',
  'install',
  'news',
  'settings',
  'later',
] as const;
export type NoticeAct = (typeof NOTICE_ACTS)[number];

/** All that the page of the notice draws. */
export type NoticeState = {
  language: 'en' | 'vi';
  title: string;
  /** Empty: there is nothing more to say. */
  detail: string;
  /** From 0 to 100. Null: it goes on, and nobody knows how far it is. */
  share: number | null;
  /** The bar is there. */
  isBusy: boolean;
  main: { act: Exclude<NoticeAct, 'later' | 'settings'>; label: string } | null;
  /** What the X is called. Null: there is no way back any more. */
  later: string | null;
  /** The way to the settings of updates. Absent: not offered. */
  more?: string;
};
/** Null: as the system says. */
export type NoticeLook = {
  calm: boolean | null;
  colours: Record<string, string>;
};
