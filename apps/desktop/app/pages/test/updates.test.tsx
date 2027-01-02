import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import {
  isOpenable,
  type UpdateNews,
  type UpdateSettings,
} from '../../src/shared/updates';
import { updatesEn, updatesVi } from '../../src/shared/updates-text';
import { Updates } from '../src/ui/app/settings/updates';
import { drawNews } from './news-drawn';

const NEWS: UpdateNews = {
  is: 'none',
  current: '1.0.1',
  available: null,
  progress: null,
  failed: null,
  why: null,
  canRetry: false,
  checkedAt: Date.UTC(2026, 11, 29, 7),
  auto: true,
  when: 'idle',
  modes: ['idle', 'ask', 'quit'],
  enrollment: null,
};
const channels: UpdateSettings['channels'] = {
  current: 'nightly',
  choices: ['stable', 'nightly'],
  ready: ['stable', 'nightly'],
  canOpen: true,
  opening: null,
};
const draw = (
  update: Partial<UpdateNews> | null,
  language: 'en' | 'vi' = 'en',
  more: Partial<typeof channels> = {},
  canAccept = false
) => {
  const updates = {
    update: update && { ...NEWS, ...update },
    canAccept,
    channels: { ...channels, ...more },
  };
  const html = drawNews(<Updates updates={updates} />, language);
  return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document
    .body;
};
const buttons = (body: ReturnType<typeof draw>) =>
  [...body.querySelectorAll('button')].map((one) => one.textContent?.trim());

test('both languages show the versions, the last good check and its controls', () => {
  for (const [language, words] of [
    ['en', updatesEn],
    ['vi', updatesVi],
  ] as const) {
    const body = draw({ enrollment: 'needed' }, language);
    const text = body.textContent ?? '';
    expect(text).toContain('1.0.1');
    expect(text).toContain('2026');
    for (const key of [
      'none',
      'auto',
      'when',
      'notEnrolled',
      'channel',
    ] as const)
      expect(text).toContain(words[`appUpdates.${key}`]);
    expect(buttons(body)).toContain(words['appUpdates.check']);
    expect(buttons(body)).toContain(words['appUpdates.export']);
  }
});

test('the channel and the backup are two rows with one control each', () => {
  for (const [language, words] of [
    ['en', updatesEn],
    ['vi', updatesVi],
  ] as const)
    for (const canOpen of [true, false]) {
      const body = draw({}, language, { canOpen });
      const rows = [...body.querySelectorAll('.settings-row')];
      const row = (key: 'channel' | 'backup') =>
        rows.find(
          (one) =>
            one.querySelector('[data-slot=settings-row-title]')?.textContent ===
            words[`appUpdates.${key}`]
        );
      const controls = (key: 'channel' | 'backup') =>
        row(key)?.querySelectorAll('.settings-row-control button') ?? [];
      expect(controls('channel')).toHaveLength(1);
      expect(row('channel')?.querySelector('[role=combobox]')).not.toBeNull();
      const [copy, ...rest] = controls('backup');
      expect(rest).toEqual([]);
      expect(copy?.textContent).toBe(words['appUpdates.export']);
      expect(body.textContent).toContain(
        words[canOpen ? 'appUpdates.channelHint' : 'appUpdates.noChannel']
      );
    }
  // Another app is just being opened, and a copy can be made all the same.
  const busy = draw({ is: 'loading' }, 'en', { opening: 'stable' });
  const copy = [...busy.querySelectorAll('button')].find(
    (one) => one.textContent === updatesEn['appUpdates.export']
  );
  expect(copy?.hasAttribute('disabled')).toBe(false);
});

test('Install now is there only for a verified version', () => {
  const install = updatesEn['appUpdates.install'];
  for (const is of [
    'idle',
    'checking',
    'loading',
    'available',
    'preparing',
    'installing',
    'failed',
  ] as const)
    expect(buttons(draw({ is, available: '1.0.2' }))).not.toContain(install);
  const ready = draw({ is: 'ready', available: '1.0.2' });
  expect(buttons(ready)).toContain(install);
  expect(ready.textContent).toContain('New version: 1.0.2');
});

test('a restart that did not go ahead says why beside its button', () => {
  const updates = {
    ...{ update: { ...NEWS, is: 'ready', available: '1.0.2' } as const },
    ...{ stayed: 'writing' as const, channels },
  };
  for (const [language, words] of [
    ['en', 'Mira is still writing'],
    ['vi', 'Mira vẫn đang viết'],
  ] as const) {
    const html = drawNews(<Updates updates={updates} />, language);
    const { body } = parseHTML(
      `<!doctype html><html><body>${html}</body></html>`
    ).document;
    expect(body.querySelector('[role=alert]')?.textContent).toContain(words);
  }
});

test('the time of an update can be chosen only while they are on', () => {
  const when = updatesEn['appUpdates.when'];
  expect(draw({ auto: false }).textContent).not.toContain(when);
  // An older choice that is none of these is named as none of them.
  const partial = draw({ when: null });
  expect(partial.textContent).toContain(when);
  expect(partial.textContent).toContain(updatesEn['appUpdates.choose']);
});

test('a failure says what and why, never that this is the newest version', () => {
  for (const [language, words] of [
    ['en', updatesEn],
    ['vi', updatesVi],
  ] as const) {
    const failed = { is: 'failed', failed: 'check', why: 'offline' } as const;
    const body = draw({ ...failed, canRetry: true }, language);
    const text = body.textContent ?? '';
    expect(text).toContain(words['appUpdates.failedCheck']);
    expect(text).toContain(words['appUpdates.offline']);
    expect(text).not.toContain(words['appUpdates.none']);
    // The last good check stays.
    expect(text).toContain('2026');
    expect(buttons(body)).toContain(words['appUpdates.retry']);
    const blocked = draw({ ...failed, why: 'blocked' }, language);
    expect(blocked.textContent).toContain(words['appUpdates.blocked']);
    expect(buttons(blocked)).not.toContain(words['appUpdates.retry']);
    expect(buttons(blocked)).toContain(words['appUpdates.check']);
  }
});

test('an offer that has expired is no failure, and nobody is called up to date', () => {
  for (const [language, words] of [
    ['en', updatesEn],
    ['vi', updatesVi],
  ] as const) {
    const offerEndedAt = Date.UTC(2025, 5, 15, 7);
    const body = draw({ is: 'unoffered', offerEndedAt }, language);
    const text = body.textContent ?? '';
    expect(text).toContain(words['appUpdates.unoffered']);
    const [ended] = words['appUpdates.offerEnded'].split('{when}');
    expect(text).toContain(ended!);
    expect(text).toContain('2025');
    // The last good check stays beside it.
    expect(text).toContain('2026');
    for (const key of ['none', 'failedCheck', 'unknown'] as const)
      expect(text).not.toContain(words[`appUpdates.${key}`]);
    expect(buttons(body)).toContain(words['appUpdates.check']);
    for (const key of ['retry', 'install', 'accept'] as const)
      expect(buttons(body)).not.toContain(words[`appUpdates.${key}`]);
    // Its time is told only with this state.
    expect(draw({ offerEndedAt }, language).textContent).not.toContain(ended!);
  }
});

test('an enrollment that nobody has seen yet is not called a failure', () => {
  const { textContent } = draw({ enrollment: 'unknown' });
  expect(textContent).toContain(updatesEn['appUpdates.enrollUnknown']);
  expect(textContent).not.toContain('couldn’t');
});

test('a version that waits for a yes can be loaded from here', () => {
  const accept = updatesEn['appUpdates.accept'];
  const waits = { is: 'available', available: '1.0.2' } as const;
  expect(buttons(draw(waits, 'en', {}, true))).toContain(accept);
  expect(buttons(draw(waits))).not.toContain(accept);
});

test('the picker of channels opens also where none can be chosen', () => {
  const closed = draw(null, 'en', { canOpen: false, ready: [] });
  expect(closed.textContent).toContain(updatesEn['appUpdates.noChannel']);
  const picker = [...closed.querySelectorAll('[role=combobox]')].at(-1);
  expect(picker?.hasAttribute('disabled')).toBe(false);
});

test('only a channel with a file can be chosen', () => {
  const one = { ...channels, ready: ['stable'] as const };
  expect(isOpenable({ ...one, current: 'stable' }, 'nightly')).toBe(false);
  expect(isOpenable(one, 'stable')).toBe(true);
  expect(isOpenable(one, 'nightly')).toBe(true);
  expect(isOpenable({ ...one, canOpen: false }, 'stable')).toBe(false);
});
