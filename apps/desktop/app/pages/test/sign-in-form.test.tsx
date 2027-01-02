import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { TOP_ROOM } from '../../src/main/window-top';
import { signInForms } from '../sign-in';
import { SIGN_IN_WORDS } from '../src/ui/sign-in/words';

const forms = await signInForms();
const KEEPER = new URL('../../src/preload/native-login.cts', import.meta.url);

test('the form has no script, loads nothing and sends nothing by itself', () => {
  expect(Object.keys(forms)).toEqual(['en', 'vi']);
  for (const [language, html] of Object.entries(forms)) {
    expect(html).toStartWith(`<!doctype html><html lang="${language}">`);
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("form-action 'none'");
    expect(html).toContain("base-uri 'none'");
    expect(html).not.toContain('unsafe-inline');
    const page = html.replace(/<style>[^]*<\/style>/, '');
    // The name of a kind of drawing, which nothing ever asks for.
    expect(page.replaceAll('xmlns="http://www.w3.org/2000/svg"', '')).not.toMatch(
      /<(?:script|iframe|object|embed|link|img|a)\b|\son\w+=|\s(?:action|formaction|src|href|style)=|https?:/i
    );
    expect(html).not.toMatch(/undefined|\[object/);
  }
});

test('the logo is drawn whole', () => {
  const { document } = parseHTML(forms.en ?? '');
  const [logo] = document.querySelectorAll('svg');
  expect(logo?.querySelectorAll('path[fill^="#"]').length).toBe(4);
});

test('the style is small, and the page allows exactly this one', () => {
  for (const html of Object.values(forms)) {
    const css = /<style>([^]*?)<\/style>/.exec(html)?.[1] ?? '';
    const hash = new Bun.CryptoHasher('sha256').update(css).digest('base64');
    expect(html).toContain(`style-src 'sha256-${hash}'`);
    expect(css.length).toBeLessThan(60_000);
    // Parts that were drawn have their style.
    for (const rule of ['.bg-primary', '.border-input', 'app-region'])
      expect(css).toContain(rule);
  }
});

test('every part that the app looks for is there, once', () => {
  const asked = [
    ...readFileSync(KEEPER, 'utf8').matchAll(/(?:element|input)\('([a-z]+)'\)/g),
  ].map(([, id]) => id);
  expect(asked.length).toBeGreaterThan(5);
  for (const html of Object.values(forms)) {
    const { document } = parseHTML(html);
    const ids = ['primary', 'factor', 'email', 'secret', 'proof', 'website'];
    for (const id of [...ids, 'forgot', 'change', ...asked])
      expect(document.querySelectorAll(`#${id}`).length).toBe(1);
    for (const form of document.querySelectorAll('form')) {
      expect(form.querySelectorAll('h1').length).toBe(1);
      expect(form.querySelectorAll('button[type=submit]').length).toBe(1);
    }
    // No other button can send the form.
    expect(document.querySelectorAll('button:not([type])').length).toBe(0);
  }
});

test('each field has its name, its hint and a place for what went wrong', () => {
  for (const html of Object.values(forms)) {
    const { document } = parseHTML(html);
    const fields = document.querySelectorAll('input');
    expect(fields.length).toBe(3);
    for (const field of fields) {
      const label = document.querySelector(`label[for="${field.id}"]`);
      expect(label?.textContent).toBeTruthy();
      expect(field.getAttribute('placeholder')).toBeTruthy();
      for (const id of (field.getAttribute('aria-describedby') ?? '').split(' '))
        expect(document.querySelector(`#${id}`)).toBeTruthy();
      expect(field.hasAttribute('value')).toBe(false);
    }
    const auto = [...fields].map((field) => field.getAttribute('autoComplete'));
    expect(auto).toEqual(['username', 'current-password', 'one-time-code']);
    expect(document.querySelector('#secret')?.getAttribute('type')).toBe(
      'password'
    );
  }
});

test('both languages say the same things in their own words', () => {
  const { en, vi } = SIGN_IN_WORDS;
  expect(Object.keys(vi)).toEqual(Object.keys(en));
  for (const key of Object.keys(en) as (keyof typeof en)[])
    expect(vi[key]).not.toBe(en[key]);
  for (const words of [en, vi]) expect(words.wait).toContain('{n}');
});

test('the strip that moves the window is as high as its buttons need', () => {
  expect(forms.en).toContain(`h-[${TOP_ROOM}px]`);
});

test('no way through the browser is there before the website names it', () => {
  for (const html of Object.values(forms)) {
    const { document } = parseHTML(html);
    for (const id of ['ways', 'waiting', 'account', 'unsaved'])
      expect(document.querySelector(`#${id}`)?.hasAttribute('hidden')).toBe(
        true
      );
    expect(document.querySelectorAll('#ways button[type=button]').length).toBe(5);
  }
});
