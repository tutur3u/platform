import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

let system = 'en-GB';
Object.assign(globalThis, { electronApp: { getLocale: () => system } });
registerHooks({
  resolve: (name, context, next) =>
    name === 'electron'
      ? {
          url: 'data:text/javascript,export const app = globalThis.electronApp',
          shortCircuit: true,
        }
      : next(name, context),
});
const { appLanguage, appLocale, appText, onLanguage, useLanguage } =
  await import('../src/main/language.ts');

test('without a choice the app follows this computer', () => {
  useLanguage(null);
  assert.equal(appLocale(), 'en-GB');
  assert.equal(appText.retry, 'Try again');
  system = 'vi-VN';
  assert.equal(appLanguage(), 'vi');
  assert.equal(appText.retry, 'Thử lại');
  system = 'en-GB';
});

test('a choice changes each word at once and is told only if it is another', () => {
  let told = 0;
  const stop = onLanguage(() => (told += 1));
  useLanguage('en');
  assert.equal(told, 0, 'it was English already');
  useLanguage('vi');
  assert.equal(appText.retry, 'Thử lại');
  assert.equal({ ...appText }.leave, 'Rời đi');
  useLanguage('vi');
  assert.equal(told, 1);
  useLanguage('system');
  assert.equal(appText.retry, 'Try again');
  assert.equal(told, 2);
  stop();
  useLanguage('vi');
  assert.equal(told, 2);
});
