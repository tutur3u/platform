import {
  resolveStatusPageLocale,
  STATUS_PAGE_CSS,
} from '@tuturuuu/ui/custom/status-page';
import { createHash } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { getTranslations } from 'next-intl/server';
import { LOCALE_COOKIE_NAME } from '@/constants/common';
import { DESKTOP_APPROVE_PATH, DESKTOP_SIGN_IN_ORIGIN } from './config';
import { DESKTOP_PAGE_HEADERS, DESKTOP_SIGN_IN_PATH } from './page-headers';
import type { DesktopSignInRequest } from './attempt';
import { channels } from './channels';

export function escapeHtml(value: string) {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');
}

/**
 * The number the page and the app both show. The app computes the same one:
 * the first four bytes of the SHA-256 of the challenge text, as an unsigned
 * number, its last six digits. It is no secret and proves nothing by itself.
 */
export function signInNumber(challenge: string) {
  const digits = String(
    createHash('sha256').update(challenge).digest().readUInt32BE(0) % 1_000_000
  ).padStart(6, '0');
  return `${digits.slice(0, 3)} ${digits.slice(3)}`;
}

export function pageAddress({ attempt }: DesktopSignInRequest) {
  return `${DESKTOP_SIGN_IN_PATH}?${new URLSearchParams({ attempt })}`;
}

/** The ways that the login page can begin by itself. */
const BY_ITSELF: readonly string[] = ['google', 'apple', 'github'];

/** The login page, which comes back to this page. */
export function loginAddress(
  values: DesktopSignInRequest,
  secondFactor = false
) {
  const login = new URL('/login', DESKTOP_SIGN_IN_ORIGIN);
  if (secondFactor) login.searchParams.set('mfa', 'totp');
  else if (BY_ITSELF.includes(values.way))
    login.searchParams.set('provider', values.way);
  login.searchParams.set('nextUrl', pageAddress(values));
  return login.href;
}

// The button appears a moment after the page opens, so the second half of a
// double click does not press it. CSS only: the page may not run scripts.
const PAGE_CSS = `${STATUS_PAGE_CSS}
.ttr-sp__account{margin:1rem 0 0;font-weight:600;overflow-wrap:anywhere}
.ttr-sp__warn{margin:1rem 0 0;line-height:1.5}
.ttr-sp__warn--link{font-weight:600}
.ttr-sp__number{margin:1rem 0 0;font-size:2rem;font-weight:700;letter-spacing:.08em;font-variant-numeric:tabular-nums}
.ttr-sp__actions [data-primary]{animation:desktop-continue 0s 1s both}
@keyframes desktop-continue{from{visibility:hidden}to{visibility:visible}}`;

type PageContent =
  | { kind: 'continue'; approval: string; email: string }
  | { kind: 'again'; approval: string; email: string; isOtherWay: boolean }
  | { kind: 'second-factor'; email: string }
  | { kind: 'return'; address: string }
  | { kind: 'failed' | 'unavailable' | 'cancelled' };

export const pageLocale = (request: NextRequest): 'en' | 'vi' =>
  resolveStatusPageLocale(
    request.cookies.get(LOCALE_COOKIE_NAME)?.value,
    request.headers.get('accept-language')?.split(/[,;]/u)[0]
  ) === 'vi'
    ? 'vi'
    : 'en';

export async function renderDesktopSignInPage(
  request: NextRequest,
  content: PageContent,
  values: DesktopSignInRequest | null,
  status = 200
) {
  const locale = pageLocale(request);
  const t = await getTranslations({ locale, namespace: 'desktop-sign-in' });
  const text = (key: Parameters<typeof t>[0]) => escapeHtml(t(key));
  const line = (value: string) => `<p class="ttr-sp__desc">${value}</p>`;
  const account = (email: string) =>
    `<p class="ttr-sp__account">${escapeHtml(email)}</p>`;
  const send = (fields: Record<string, string>, button: string) =>
    `<form method="post" action="${DESKTOP_APPROVE_PATH}">${Object.entries(
      fields
    )
      .map(
        ([name, value]) =>
          `<input type="hidden" name="${name}" value="${escapeHtml(value)}" />`
      )
      .join('')}${button}</form>`;
  const cancel = values
    ? send(
        { action: 'cancel', attempt: values.attempt },
        `<button data-action="cancel" type="submit">${text('cancel')}</button>`
      )
    : '';
  const form = (action: 'continue' | 'again', approval: string) =>
    values
      ? `<div class="ttr-sp__actions">${send(
          { action, approval, attempt: values.attempt },
          `<button data-action="${action}" data-primary="" type="submit">${text(action === 'continue' ? 'continue' : 'sign_in_again')}</button>`
        )}${cancel}</div>`
      : '';

  // Whoever gets the address of the next page may use the code in it.
  const neverShare = `<p class="ttr-sp__warn">${text('warning_share')}</p>`;
  let title = text('title');
  let body: string;
  // A form may only lead to our own site, so the page itself goes on.
  let goesOn = '';
  if (content.kind === 'continue' && values) {
    body = [
      line(escapeHtml(channels[values.channel].name)),
      line(
        text('started') +
          ' ' +
          escapeHtml(
            new Date(values.startedAt)
              .toISOString()
              .replace('T', ' ')
              .slice(0, 19)
          ) +
          ' UTC'
      ),
      line(text('description')),
      account(content.email),
      // Before the number, so that a screen reader says what it is for.
      `<p class="ttr-sp__warn">${text('warning_number')}</p>`,
      `<p class="ttr-sp__number">${signInNumber(values.challenge)}</p>`,
      `<p class="ttr-sp__warn ttr-sp__warn--link">${text('warning_link')}</p>`,
      neverShare,
      form('continue', content.approval),
    ].join('');
  } else if (content.kind === 'again' && values) {
    title = text('again_title');
    body = [
      account(content.email),
      line(text(content.isOtherWay ? 'again_way' : 'again_description')),
      form('again', content.approval),
    ].join('');
  } else if (content.kind === 'return') {
    const address = escapeHtml(content.address);
    title = text('return_title');
    goesOn = `<meta http-equiv="refresh" content="0;url=${address}" />`;
    body = `${line(text('return_description'))}${neverShare}<div class="ttr-sp__actions"><a data-action="return" data-primary="" href="${address}">${text('return_action')}</a></div>`;
  } else if (content.kind === 'cancelled') {
    title = text('cancelled');
    body = '';
  } else if (content.kind === 'unavailable') {
    title =
      values?.channel === 'canary'
        ? text('canary_staff_only')
        : text('unavailable');
    body = cancel && `<div class="ttr-sp__actions">${cancel}</div>`;
  } else if (content.kind === 'second-factor' && values) {
    title = text('second_factor_title');
    body = `${account(content.email)}${line(text('second_factor_description'))}<div class="ttr-sp__actions"><a data-action="second-factor" data-primary="" href="${escapeHtml(loginAddress(values, true))}">${text('second_factor_action')}</a>${cancel}</div>`;
  } else {
    title = text('failed_title');
    body = line(text('failed_description'));
  }

  return new Response(
    `<!doctype html>
<html lang="${locale}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <meta name="robots" content="noindex" />
    ${goesOn}
    <title>${title} · Tuturuuu</title>
    <style>${PAGE_CSS}</style>
  </head>
  <body>
    <div class="ttr-sp" data-chrome="page">
      <main class="ttr-sp__main" aria-labelledby="desktop-sign-in-title">
        <div class="ttr-sp__panel">
          <h1 class="ttr-sp__title" id="desktop-sign-in-title">${title}</h1>
          ${body}
        </div>
      </main>
    </div>
  </body>
</html>`,
    {
      headers: {
        ...DESKTOP_PAGE_HEADERS,
        'Content-Type': 'text/html; charset=utf-8',
      },
      status,
    }
  );
}
