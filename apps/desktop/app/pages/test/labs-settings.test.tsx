import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { LABS, LABS_HERE } from '../../src/shared/labs';
import { TEAM_HERE } from '../../src/shared/team/screens';
import Labs, { labsQuery } from '../src/ui/app/settings/labs';
import { valQuery } from '../src/ui/app/settings/val-switch';
import { NOTICE_VERSION, type ValSwitch } from '../../src/shared/val/notice';
import { settingsHere } from '../src/ui/app/settings/list';
import { en, vi } from '../src/ui/app/texts/labs';
import { I18nProvider } from '../src/ui/i18n';

const draw = (
  tabs: boolean,
  language: string,
  computer?: boolean,
  val?: ValSwitch
) => {
  const client = new QueryClient();
  client.setQueryData(labsQuery.queryKey, {
    tabs,
    search: tabs,
    home: tabs,
    stage: tabs,
    computer,
  });
  if (val) client.setQueryData(valQuery.queryKey, val);
  // Bun has no page and no language; the texts ask for both.
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language },
  });
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  try {
    return renderToString(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <Labs labs={LABS} team={false} />
        </QueryClientProvider>
      </I18nProvider>
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
};

test('Labs says that experiments may go, and shows a named switch for each', () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const)
    for (const isOn of [true, false]) {
      const html = draw(isOn, language);
      expect(html).toContain(words['labs.hint']);
      expect(html.split('role="switch"').length - 1).toBe(LABS.length);
      expect(html).toContain(`aria-label="${words['labs.tabs']}"`);
      expect(html).toContain(`aria-label="${words['labs.search']}"`);
      expect(html).toContain(`aria-label="${words['labs.home']}"`);
      expect(html).toContain(`aria-checked="${isOn}"`);
    }
});

test('the page is in the list only if this build has an experiment', () => {
  const ids = settingsHere({ lumen: true, lock: true }).map(({ id }) => id);
  expect(ids.includes('labs')).toBe(LABS_HERE.length > 0 || TEAM_HERE);
});

test('Computer use appears only for a supported session in either language', () => {
  for (const [language, words] of [['en', en], ['vi', vi]] as const) {
    expect(draw(false, language)).not.toContain(words['labs.computer']);
    const html = draw(false, language, false);
    expect(html).toContain(`aria-label="${words['labs.computer']}"`);
    expect(html).toContain(words['labs.computerHint']);
    expect(html.split('role="switch"').length - 1).toBe(LABS.length + 1);
  }
});

test('Val is hidden without a session, offers retry when unknown, and stays off until accepted', () => {
  for (const [language, unknown, retry] of [
    ['en', 'Could not check sign-in status. Try again.', 'Retry'],
    ['vi', 'Không kiểm tra được trạng thái đăng nhập. Hãy thử lại.', 'Thử lại'],
  ] as const) {
    expect(draw(false, language)).not.toContain('RMIT Val');
    const unavailable = draw(false, language, undefined, { is: 'unavailable' });
    expect(unavailable).toContain(unknown);
    expect(unavailable).toContain(retry);
    expect(unavailable).not.toContain('aria-label="RMIT Val"');
    for (const state of [
      { is: 'signed-out' },
      { is: 'off', version: NOTICE_VERSION, round: 1 },
      { is: 'on', round: 2, hasKey: true },
    ] as const) {
      const html = draw(false, language, undefined, state);
      const tag = html.match(/<[^>]*aria-label="RMIT Val"[^>]*>/)?.[0];
      expect(tag).toBeDefined();
      expect(tag).toContain('aria-checked="' + String(state.is === 'on') + '"');
      if (state.is === 'signed-out') expect(tag).toContain('disabled');
    }
  }
});

test('Labs says where to add a Val key only in an app that takes none', () => {
  for (const [language, elsewhere] of [
    ['en', 'This test app takes no Val key. Add your key in Tuturuuu (Canary).'],
    [
      'vi',
      'Ứng dụng thử nghiệm này không nhận khóa Val. Hãy thêm khóa trong Tuturuuu (Canary).',
    ],
  ] as const)
    for (const state of [
      { is: 'off', version: NOTICE_VERSION, round: 1 },
      { is: 'on', round: 2, hasKey: false },
    ] as const) {
      expect(draw(false, language, undefined, state)).not.toContain(elsewhere);
      const keyless = { ...state, isKeyless: true } as const;
      expect(draw(false, language, undefined, keyless)).toContain(elsewhere);
    }
});
