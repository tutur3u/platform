import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { startBridgePreset } from '../vite/preset';

const appRoot = 'file:///repo/apps/cms/vite.config.ts';
const isClientModule = (path: string) =>
  /^\s*['"]use client['"]/u.test(readFileSync(path, 'utf8'));

function satelliteAliasTarget() {
  const preset = startBridgePreset({ appRoot, app: 'cms' }, {});
  return preset.alias.find(
    (alias) => String(alias.find) === '/^@tuturuuu\\/satellite\\/i18n$/u'
  )?.replacement;
}

describe('@tuturuuu/satellite/i18n server safety', () => {
  it('aliases to a server-safe entry whose locale data is not a client module', () => {
    const target = satelliteAliasTarget();
    expect(target).toMatch(/src\/intl\/satellite-i18n\.ts$/u);
    // In an RSC graph every export of a 'use client' module is a client
    // reference, so `routing.locales` would read as undefined server-side.
    expect(isClientModule(target as string)).toBe(false);
    const source = readFileSync(target as string, 'utf8');
    expect(source).toMatch(
      /export \{[^}]*\brouting\b[^}]*\} from '\.\/satellite-locales'/u
    );
    const locales = fileURLToPath(
      new URL('./satellite-locales.ts', import.meta.url)
    );
    expect(isClientModule(locales)).toBe(false);
  });

  it('gives a server-side import real routing data', async () => {
    const satellite = await import('./satellite-i18n');
    expect(satellite.routing.locales).toEqual(['en', 'vi']);
    expect(satellite.routing.defaultLocale).toBe('en');
    // The middleware would build a Link header from X-Forwarded-Host.
    expect(satellite.routing.alternateLinks).toBe(false);
    expect(satellite.supportedLocales).toEqual(['en', 'vi']);
    // What CMS i18n/request.ts does through resolveRequestLocale.
    expect(satellite.routing.locales.includes('vi')).toBe(true);
    expect(satellite.routing.localePrefix).toBe('never');
    expect(typeof satellite.redirect).toBe('function');
    expect(typeof satellite.Link).toBe('function');
  });

  it('keeps the locale out of paths in the current locale', async () => {
    const { localize } = await import('./satellite-locales');
    expect(localize('/people', 'vi')).toBe('/people');
    expect(localize('/vi/people?x=1', 'vi', 'vi')).toBe('/people?x=1');
    expect(localize('/en', 'en', 'en')).toBe('/');
    expect(localize('/people', 'en', 'en')).toBe('/people');
  });

  it('prefixes a path in another locale once so the proxy can switch it', async () => {
    const { localize } = await import('./satellite-locales');
    expect(localize('/people', 'vi', 'en')).toBe('/vi/people');
    expect(localize('/vi/people', 'en', 'vi')).toBe('/en/people');
    expect(localize('/', 'vi', 'en')).toBe('/vi');
    expect(localize('/people', 'fr', 'en')).toBe('/people');
    expect(localize('/en?source=sidebar', 'vi', 'en')).toBe(
      '/vi?source=sidebar'
    );
    expect(localize('/vi#top', 'en', 'vi')).toBe('/en#top');
    expect(localize('//evil.example/x', 'vi', 'en')).toBe('//evil.example/x');
    expect(localize('https://evil.example', 'vi', 'en')).toBe(
      'https://evil.example'
    );
  });

  it('strips a locale before a query or fragment', async () => {
    const { localize } = await import('./satellite-locales');
    expect(localize('/en?source=sidebar', 'en', 'en')).toBe('/?source=sidebar');
    expect(localize('/vi#top', 'vi')).toBe('/#top');
    expect(localize('/english', 'en', 'en')).toBe('/english');
  });

  it('never turns a stripped path into a network-path reference', async () => {
    const { localize, localizedPath } = await import('./satellite-locales');
    for (const href of [
      '/en//evil.example',
      '/vi//evil.example/x',
      '/en/\\evil.example',
      '/en/\t/evil.example',
      '/vi///\\evil.example',
    ]) {
      for (const [locale, current] of [
        ['en', 'en'],
        ['vi', undefined],
        ['vi', 'en'],
      ] as const) {
        const path = localize(href, locale, current);
        expect(path, `${href} ${locale}`).not.toMatch(/^\/[\s/\\]/u);
        expect(new URL(path, 'https://tuturuuu.com/').origin).toBe(
          'https://tuturuuu.com'
        );
      }
    }
    expect(localize('/en//evil.example', 'en', 'en')).toBe('/evil.example');
    expect(localizedPath('//evil.example', 'vi', 'en')).toBeNull();
    expect(localizedPath('/\\evil.example', 'vi', 'en')).toBeNull();
  });

  it('keeps the client module exporting the same data for existing imports', async () => {
    const client = await import('./localized-navigation');
    const server = await import('./satellite-locales');
    expect(client.routing).toBe(server.routing);
    expect(client.supportedLocales).toBe(server.supportedLocales);
  });
});
