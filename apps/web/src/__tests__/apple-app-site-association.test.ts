import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

type Component = {
  '/': string;
  '?'?: Record<string, string>;
  exclude?: boolean;
};

const association = JSON.parse(
  readFileSync(
    path.resolve(
      __dirname,
      '../../public/.well-known/apple-app-site-association'
    ),
    'utf8'
  )
) as { applinks: { details: { components: Component[] }[] } };
const components = association.applinks.details[0]!.components;

/** Apple's rule: `*` matches any run of characters, `?` one character. */
function pattern(value: string) {
  const source = value
    .split('')
    .map((char) =>
      char === '*'
        ? '.*'
        : char === '?'
          ? '.'
          : char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    )
    .join('');
  return new RegExp(`^${source}$`);
}

/** The first matching component decides, as on iOS. */
function opensApp(link: string) {
  const url = new URL(link, 'https://tuturuuu.com');
  for (const component of components) {
    if (!pattern(component['/']).test(url.pathname)) continue;
    const query = component['?'];
    if (
      query &&
      !Object.entries(query).every(([key, value]) =>
        pattern(value).test(url.searchParams.get(key) ?? '')
      )
    )
      continue;
    return !component.exclude;
  }
  return false;
}

describe('iOS universal links', () => {
  it('open Meet room links in the app', () => {
    expect(opensApp('/meet/r/abc123-def456')).toBe(true);
    expect(opensApp('/meet/vi/r/abc123-def456')).toBe(true);
    expect(opensApp('/meet/en/r/abc123-def456')).toBe(true);
  });

  it('keep Meet pages the app cannot open in the browser', () => {
    expect(
      opensApp('/meet/personal/meetings/5e5217de-9bb3-4e20-8d99-526ad3e7e34f')
    ).toBe(false);
    expect(opensApp('/meet/personal/settings')).toBe(false);
    expect(opensApp('/meet/personal/plans')).toBe(false);
  });

  it('let any link opt out of the app', () => {
    expect(opensApp('/meet/r/abc123-def456?native=0')).toBe(false);
    expect(opensApp('/meet/r/abc123-def456?openInBrowser=1')).toBe(false);
    expect(opensApp('/personal/tasks?native=0')).toBe(false);
  });

  it('still open the other app destinations', () => {
    expect(opensApp('/personal/tasks/boards/1')).toBe(true);
    expect(opensApp('/personal/meet')).toBe(true);
    expect(opensApp('/personal/calendar')).toBe(true);
  });
});
