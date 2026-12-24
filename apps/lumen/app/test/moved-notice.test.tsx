import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MovedRow, undisturbed } from '../src/ui/components/moved-notice';
import { QuietLine } from '../src/ui/components/quiet-line';
import { I18nProvider } from '../src/ui/i18n';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { pretendBrowser } from './benchmark-sample';

let restore = () => {};
const before = { document: Object.getOwnPropertyDescriptor(globalThis, 'document'), window: Object.getOwnPropertyDescriptor(globalThis, 'window') };
afterEach(() => {
  restore();
  restore = () => {};
  for (const name of ['document', 'window'] as const) {
    if (before[name]) Object.defineProperty(globalThis, name, before[name]);
    else Reflect.deleteProperty(globalThis, name);
  }
});

function row(language: 'en' | 'vi', moved?: { data: 'stays' | 'move'; shown: boolean } | null) {
  restore();
  restore = pretendBrowser(language);
  const client = new QueryClient();
  client.setQueryData(['desktop-update'], { version: '0.6.6', automatic: true, phase: 'current', next: null, moved });
  return renderToStaticMarkup(<I18nProvider><QueryClientProvider client={client}><MovedRow /></QueryClientProvider></I18nProvider>);
}

test('About says it only while a notice holds, with what is true for the data, and leads to one fixed address', () => {
  for (const none of [undefined, null]) expect(row('en', none)).toBe('');
  for (const [language, words] of [['en', en], ['vi', vi]] as const) for (const shown of [false, true]) {
    const stays = row(language, { data: 'stays', shown });
    expect(stays).toContain(`${words['moved.line']} ${words['moved.stays']}`);
    expect(stays).not.toContain(words['moved.move']);
    const move = row(language, { data: 'move', shown });
    expect(move).toContain(`${words['moved.line']} ${words['moved.move']}`);
    expect(move).not.toContain(words['moved.stays']);
    for (const html of [stays, move]) expect([...html.matchAll(/href="([^"]+)"/g)].map((link) => link[1])).toEqual(['https://tuturuuu.com/download']);
  }
});

test('the line can be put off with a word, and other lines keep their cross', () => {
  restore = pretendBrowser('en');
  const line = (later?: string) => renderToStaticMarkup(<I18nProvider><QuietLine action="Go" later={later} onAction={() => {}} onClose={() => {}}>Words</QuietLine></I18nProvider>);
  expect(line('Later')).toContain('>Later</button>');
  expect(line('Later')).not.toContain(`aria-label="${en['app.close']}"`);
  expect(line()).toContain(`aria-label="${en['app.close']}"`);
  expect(line()).toContain('Words ·');
});

test('it waits for whatever is open or going on, and also when nobody can tell', async () => {
  const page = (change: { focus?: boolean; open?: boolean; holding?: unknown; occupied?: unknown } = {}) => {
    const { focus = true, open = false, holding = '', occupied = false } = change;
    const answer = (value: unknown) => value === undefined ? undefined : async () => { if (value instanceof Error) throw value; return value; };
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { hasFocus: () => focus, querySelector: () => open ? {} : null } });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { lumenHolding: 'holding' in change ? answer(change.holding) : answer(holding), lumenOccupied: 'occupied' in change ? answer(change.occupied) : answer(occupied) } });
    return undisturbed();
  };
  expect(await page()).toBe(true);
  for (const busy of [{ focus: false }, { open: true }, { holding: 'typing' }, { holding: 'answering' }, { occupied: true }, { holding: undefined }, { occupied: undefined }, { holding: new Error('gone') }, { occupied: new Error('gone') }]) {
    expect([busy, await page(busy)]).toEqual([busy, false]);
  }
});
