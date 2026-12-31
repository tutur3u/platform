import type { RecordApp } from '../../shared/app-records/changes.ts';
import { type AppLanguage, appName } from '../../shared/apps/words.ts';
import type { Earlier } from '../this-mac/place.ts';

const TEXT = {
  en: {
    title: (app: string) => `Open an earlier copy of ${app}?`,
    which: (at: string, all: string) => `Copy ${at} of ${all}.`,
    changed: (when: string) => `Last changed: ${when}.`,
    entries: (count: string) => `Entries: ${count}.`,
    text: 'Tuturuuu can’t open the current file. It stays on this Mac, and nothing is deleted. Changes made after this copy aren’t in it.',
    ...{ use: 'Use this copy', older: 'Older copy', cancel: 'Cancel' },
    none: (app: string) => `There is no earlier copy of ${app}`,
    noneText:
      'Tuturuuu can’t open the current file and has no copy that it could use. Nothing was deleted.',
    ok: 'OK',
  },
  vi: {
    title: (app: string) => `Mở một bản sao trước đó của ${app}?`,
    which: (at: string, all: string) => `Bản sao ${at} trên ${all}.`,
    changed: (when: string) => `Thay đổi lần cuối: ${when}.`,
    entries: (count: string) => `Số mục: ${count}.`,
    text: 'Tuturuuu không mở được tệp hiện tại. Tệp đó vẫn được giữ trên máy Mac này và không có gì bị xóa. Bản sao không có những thay đổi được thực hiện sau đó.',
    ...{ use: 'Dùng bản sao này', older: 'Bản cũ hơn', cancel: 'Hủy' },
    none: (app: string) => `Không có bản sao nào trước đó của ${app}`,
    noneText:
      'Tuturuuu không mở được tệp hiện tại và không có bản sao nào dùng được. Không có gì bị xóa.',
    ok: 'OK',
  },
};

/** One state to go back to. The first button is the one that is chosen. */
export function copyQuestion(
  app: RecordApp,
  { changed, entries }: Pick<Earlier, 'changed' | 'entries'>,
  /** Which one of them it is, from 0 on. */
  [at, all]: readonly [number, number],
  language: AppLanguage
) {
  const t = TEXT[language];
  const number = new Intl.NumberFormat(language).format;
  const date = new Intl.DateTimeFormat(language, {
    ...{ dateStyle: 'long', timeStyle: 'short' },
  });
  const facts = [
    ...(all > 1 ? [t.which(number(at + 1), number(all))] : []),
    ...(changed === null ? [] : [t.changed(date.format(changed))]),
    t.entries(number(entries)),
  ];
  return {
    type: 'question' as const,
    message: t.title(appName(app, language)),
    detail: `${facts.join(' ')}\n\n${t.text}`,
    buttons: [t.cancel, t.use, ...(at + 1 < all ? [t.older] : [])],
    ...{ defaultId: 0, cancelId: 0 },
  };
}

export function noCopy(app: RecordApp, language: AppLanguage) {
  const t = TEXT[language];
  return {
    type: 'info' as const,
    ...{ message: t.none(appName(app, language)), detail: t.noneText },
    ...{ buttons: [t.ok], defaultId: 0, cancelId: 0 },
  };
}
