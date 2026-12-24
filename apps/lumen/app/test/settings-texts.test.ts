import { describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { ROOM } from '../src/review/context';
import { dollars } from '../src/ui/components/budget-settings';
import { shortcutKeys } from '../src/ui/components/shortcuts-section';
import { en, type MessageKey } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { AUDIT_WORDS } from '../src/ui/lib/audit-words';
import { memoryKeychain, temporaryHome } from './helpers';

const keys = Object.keys(en) as MessageKey[];

describe('settings texts', () => {
  test('a dataset has one name in each language', () => {
    // Search still finds the page under the older names. The packs that come with Lumen are collections of files, not datasets.
    const shown = keys.filter((key) => !key.startsWith('settings.keywords.') && !/^(samples|error\.sample|audit\.sample)/.test(key));
    expect(shown.filter((key) => /collection/i.test(en[key].replace(/\{\w+\}/g, '')))).toEqual([]);
    expect(shown.filter((key) => /bộ sưu tập|(?<!\p{L})tập dữ liệu/iu.test(vi[key]))).toEqual([]);
  });

  test('both languages fill in the same values', () => {
    const values = (text: string) => [...new Set(text.match(/\{\w+\}/g))].sort();
    const settings = keys.filter((key) => /^(settings|insights|audit|retention|datasets|auto|learning|memory|conversation|logs|data|profiles|chatChange)\./.test(key));
    expect(settings.length).toBeGreaterThan(200);
    for (const key of settings) expect([key, values(vi[key])]).toEqual([key, values(en[key])]);
  });

  test('warnings about cost, privacy and lost data stay', () => {
    expect(en['auto.set.aiHint']).toMatch(/Sends .*default model.*cost money/);
    expect(vi['auto.set.aiHint']).toMatch(/Gửi .*mô hình mặc định.*tốn phí/);
    // Records that did not change go along with a summary written from scratch.
    expect(en['auto.set.aiHint']).toMatch(new RegExp(`did not change.* ${ROOM.cloud.records} in all`));
    expect(vi['auto.set.aiHint']).toMatch(new RegExp(`không thay đổi.* ${ROOM.cloud.records} bản ghi`));
    // Questions about the records have a yes of their own, so their switch says all that is sent.
    for (const [key, words] of [['en', [/on this computer, without a model/, /sends what it found to your default model/, /14,000 characters/, /old ones you never opened/, /names of people/, /profile .*organizations are left out/, /One request each time/, /cost money/]],
      ['vi', [/trên máy này, không cần mô hình/, /gửi những gì tìm được tới mô hình mặc định/, /14\.000 ký tự/, /bản ghi cũ bạn chưa từng mở/, /tên người/, /Hồ sơ .*tổ chức .*không được gửi/, /một yêu cầu/, /tốn phí/]]] as const) {
      const text = (key === 'en' ? en : vi)['auto.set.aiQuestionsHint'];
      for (const word of words) expect(text).toMatch(word);
    }
    expect(en['models.jobHint.ask']).toMatch(/only if you turn that on/);
    expect(vi['models.jobHint.ask']).toMatch(/nếu bạn bật thêm/);
    // The offer on Home stands beside a switch that starts both.
    expect(en['home.briefOff']).toMatch(/^Sends records .*connections.*limit/);
    expect(vi['home.briefOff']).toMatch(/^Gửi bản ghi .*liên kết.*giới hạn/);
    expect(en['memory.useHint']).toMatch(/Sends .*to the model/);
    expect(vi['memory.useHint']).toMatch(/Gửi .*tới mô hình/);
    expect(en['settings.verboseHint']).toMatch(/prompts and replies/);
    expect(en['retention.hint']).toMatch(/until you confirm/);
    expect(vi['retention.hint']).toMatch(/khi bạn xác nhận/);
    expect(en['dataset.deleteBody']).toMatch(/cannot be undone/);
    expect(en['insights.rateConsent']).toMatch(/ExchangeRate-API/);
    expect(vi['insights.rateConsent']).toMatch(/ExchangeRate-API/);
  });
});

test('shortcuts name the keys of this computer', () => {
  expect(shortcutKeys('Mod ⇧ L', true)).toEqual([['⌘', '⇧', 'L']]);
  expect(shortcutKeys('Mod ⇧ L', false)).toEqual([['Ctrl', 'Shift', 'L']]);
  expect(shortcutKeys('Mod ↵', false)).toEqual([['Ctrl', 'Enter']]);
  expect(shortcutKeys('E / ⇧ E', false)).toEqual([['E'], ['Shift', 'E']]);
  expect(shortcutKeys('/', true)).toEqual([['/']]);
});

test('the audit has words only for changes that Lumen makes', () => {
  const data = temporaryHome();
  const app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    const real = new Set(app.routes.map((route) => `${route.method} ${route.path}`)).add('chat.answer').add('chat.change').add('projects.erased');
    for (const done of ['search', 'page', 'records_allowed', 'records_refused']) real.add(`web.${done}`);
    for (const done of ['card.opened', 'card.away', 'card.shown', 'card.updated', 'change.saved', 'change.undone', 'link.ended', 'link.restored']) real.add(`chat.${done}`);
    expect(Object.keys(AUDIT_WORDS).filter((action) => !real.has(action))).toEqual([]);
    const used = new Set<string>(Object.values(AUDIT_WORDS));
    expect(keys.filter((key) => key.startsWith('audit.') && key !== 'audit.attempt' && !used.has(key))).toEqual([]);
  } finally {
    app.close();
    data.cleanup();
  }
});

test('totals are shown to the cent, and a tiny cost is not shown as nothing', () => {
  expect(dollars(1.138348, 'en')).toBe('$1.14');
  expect(dollars(1.138348, 'vi').replace(/\s/g, ' ')).toBe('1,14 $');
  expect(dollars(0, 'en')).toBe('$0.00');
  expect(dollars(0.00012345, 'en')).toBe('$0.00012');
});
