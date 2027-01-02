import { randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import en from '../../../../messages/en.json';
import viMessages from '../../../../messages/vi.json';
import { channelNames, channels } from './channels';
import {
  loginAddress,
  pageAddress,
  renderDesktopSignInPage,
  signInNumber,
} from './page';

vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale }: { locale: string }) => {
    const messages = (locale === 'vi' ? viMessages : en)['desktop-sign-in'];
    return (key: keyof typeof messages) => messages[key];
  },
}));

const digest = () => randomBytes(32).toString('base64url');
const values = {
  attempt: digest(),
  installation: digest(),
  challenge: digest(),
  state: digest(),
  port: 50123,
  startedAt: Date.UTC(2026, 11, 29, 12, 34, 56),
  version: 'fixture',
  channel: 'dev' as const,
  way: 'google' as const,
};

it('keeps only the handle in the login and second factor return', () => {
  const path = '/native-integrity/desktop-sign-in?attempt=' + values.attempt;
  expect(pageAddress(values)).toBe(path);
  for (const second of [true, false]) {
    const login = new URL(loginAddress(values, second));
    expect(login.origin).toBe('https://tuturuuu.com');
    expect(login.searchParams.get('nextUrl')).toBe(path);
    expect(login.searchParams.has('mfa')).toBe(second);
    expect(login.searchParams.get('provider')).toBe(second ? null : 'google');
  }
  // The page can't begin these by itself. The person picks them there.
  for (const way of ['microsoft', 'passkey'] as const)
    expect(loginAddress({ ...values, way })).not.toContain('provider');
});

it('names another way when the same one would never be enough', async () => {
  for (const isOtherWay of [true, false]) {
    const response = await renderDesktopSignInPage(
      new NextRequest(loginAddress(values)),
      {
        ...{ kind: 'again', email: 'person@example.org' },
        ...{ approval: digest(), isOtherWay },
      },
      values
    );
    const html = await response.text();
    const words = en['desktop-sign-in'];
    const [said, other] = isOtherWay
      ? [words.again_way, words.again_description]
      : [words.again_description, words.again_way];
    const plain = html.replaceAll('&#39;', "'");
    expect(plain).toContain(said);
    expect(plain).not.toContain(other);
  }
});

it.each(channelNames)(
  'shows the verified %s before an explicit decision',
  async (channel) => {
    for (const locale of ['en', 'vi']) {
      const request = new NextRequest(loginAddress(values), {
        headers: { 'accept-language': locale },
      });
      const response = await renderDesktopSignInPage(
        request,
        {
          kind: 'continue',
          email: '<person>@example.org',
          approval: digest(),
        },
        { ...values, channel }
      );
      const html = await response.text();
      expect(html).toContain('lang="' + locale + '"');
      expect(html).toContain(channels[channel].name);
      expect(html).toContain('2026-12-29 12:34:56 UTC');
      expect(html).toContain('&lt;person&gt;@example.org');
      expect(html).toContain(signInNumber(values.challenge));
      expect(html).toContain('data-action="continue"');
      expect(html).toContain('data-action="cancel"');
      expect(html).not.toMatch(/<script|http-equiv|<iframe/i);
      for (const field of [values.challenge, values.state, values.installation])
        expect(html.includes(field)).toBe(false);
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect(response.headers.get('content-security-policy')).toContain(
        "frame-ancestors 'none'"
      );
    }
  }
);

it('explains the Canary staff requirement without offering approval', async () => {
  for (const [locale, messages] of [
    ['en', en],
    ['vi', viMessages],
  ] as const) {
    const request = new NextRequest(loginAddress(values), {
      headers: { 'accept-language': locale },
    });
    const response = await renderDesktopSignInPage(
      request,
      { kind: 'unavailable' },
      { ...values, channel: 'canary' },
      403
    );
    const html = await response.text();
    expect(response.status).toBe(403);
    expect(html).toContain(messages['desktop-sign-in'].canary_staff_only);
    expect(html.match(/<form/g)?.length).toBe(1);
    expect(html).toContain('data-action="cancel"');
    expect(html).not.toContain('data-action="continue"');
  }
});

it('goes back to the app by itself, and has a link for it', async () => {
  const address = 'http://127.0.0.1:50123/signed-in?code=a&state=b';
  const escaped = address.replace('&', '&amp;');
  const response = await renderDesktopSignInPage(
    new NextRequest(loginAddress(values)),
    { kind: 'return', address },
    null
  );
  const html = await response.text();
  expect(html).toContain(
    `<meta http-equiv="refresh" content="0;url=${escaped}" />`
  );
  expect(html).toContain(`href="${escaped}"`);
  expect(html).not.toContain('<form');
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.get('referrer-policy')).toBe('same-origin');
});

it('asks people to keep the address to themselves', async () => {
  const address = 'http://127.0.0.1:50123/signed-in?code=a&state=b';
  const email = 'person@example.org';
  for (const [locale, messages] of [
    ['en', en],
    ['vi', viMessages],
  ] as const)
    for (const content of [
      { kind: 'continue', approval: digest(), email },
      { kind: 'return', address },
    ] as const) {
      const response = await renderDesktopSignInPage(
        new NextRequest(loginAddress(values), {
          headers: { 'accept-language': locale },
        }),
        content,
        values
      );
      expect(await response.text()).toContain(
        messages['desktop-sign-in'].warning_share
      );
    }
});
