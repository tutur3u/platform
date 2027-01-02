import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pageAddress } from './pages';
import { appLink, arrived } from './state';

const read = (path: string) => readFileSync(resolve(__dirname, path), 'utf8');
const cases = JSON.parse(read('./link-cases.json')) as {
  opens: Record<string, string>;
  stays: string[];
};
const mac = { userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 0 };
const at = (pathname: string, search = '', hostname = 'tuturuuu.com') => ({
  hostname,
  pathname,
  search,
});

describe('the page list', () => {
  it('opens these pages and no others', () => {
    for (const path of cases.stays) expect(pageAddress(path)).toBeNull();
    for (const [path, page] of Object.entries(cases.opens))
      expect(pageAddress(path)).toBe(`https://tuturuuu.com/${page}`);
  });
});

describe('the offer', () => {
  it('names the page that is shown, on a Mac, on tuturuuu.com', () => {
    expect(appLink(at('/personal/tasks'), mac, false)).toBe(
      'tuturuuu-desktop://open/personal/tasks'
    );
    for (const [here, browser, inside] of [
      [at('/personal/tasks'), mac, true],
      [at('/personal/tasks'), { ...mac, maxTouchPoints: 5 }, false],
      [at('/personal/tasks'), { ...mac, userAgent: 'Windows' }, false],
      [at('/personal/tasks', '', 'tasks.tuturuuu.com'), mac, false],
      [at('/login'), mac, false],
      [at('/personal/tasks', '?token=abc'), mac, false],
    ] as const)
      expect(appLink(here, browser, inside)).toBeNull();
  });

  it('is never followed by itself after the app sent the page here', () => {
    for (const search of ['?openInBrowser=1', '?native=0'])
      expect(arrived('navigate', '', search)).toBe(false);
  });

  it('is followed by itself only when somebody arrives', () => {
    expect(arrived('navigate', '', '')).toBe(true);
    expect(arrived('navigate', 'https://mail.example/', '')).toBe(true);
    expect(arrived('reload', '', '')).toBe(false);
    expect(arrived('back_forward', '', '')).toBe(false);
    expect(arrived('navigate', 'https://tuturuuu.com/tasks', '')).toBe(false);
  });
});
