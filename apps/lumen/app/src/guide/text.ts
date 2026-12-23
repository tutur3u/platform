import type { MessageKey } from '../ui/i18n/en';
import type { SettingsTab } from '../ui/settings-navigation';

/** Words of the guide in both languages. `{data.add}` stands for that button's name, `{page:models}` for a settings page. */
export interface Words { en: string; vi: string }
export type Translate = (key: MessageKey) => string;

const TOKEN = /\{(page:)?([\w.-]+)\}/g;

export const pageName = (tab: SettingsTab, t: Translate) => `${t('nav.settings')} → ${t(`settings.tab.${tab}`)}`;

/** Every name a text takes from the app, so a test can check that the app still has it. */
export const names = (text: string) => [...text.matchAll(TOKEN)].map(([, page, name = '']) => ({ page: Boolean(page), name }));

/** Splits a text at the names it takes from the app, so a button is called what it is called on screen. */
export function parts(text: string, t: Translate): { text: string; name: boolean }[] {
  const result: { text: string; name: boolean }[] = [];
  let from = 0;
  for (const match of text.matchAll(TOKEN)) {
    if (match.index > from) result.push({ text: text.slice(from, match.index), name: false });
    result.push({ text: match[1] ? pageName(match[2] as SettingsTab, t) : t(match[2] as MessageKey), name: true });
    from = match.index + match[0].length;
  }
  if (from < text.length) result.push({ text: text.slice(from), name: false });
  return result;
}

export const plain = (text: string, t: Translate) => parts(text, t).map((part) => part.text).join('');
