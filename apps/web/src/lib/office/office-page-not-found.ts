import {
  resolveStatusPageLocale,
  STATUS_PAGE_COPY,
  STATUS_PAGE_CSS,
} from '@tuturuuu/ui/custom/status-page';
import { type NextRequest, NextResponse } from 'next/server';

export function officePageNotFound(request: NextRequest, locale?: string) {
  const lang = resolveStatusPageLocale(locale);
  const copy = STATUS_PAGE_COPY[lang];
  const page = copy['not-found'];

  // The proxy also runs in the Vinext RSC graph. Render only trusted static
  // status-page copy here so a denial can terminate the request in either runtime.
  const html =
    request.method === 'HEAD'
      ? null
      : `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="robots" content="noindex">
  <title>${page.documentTitle}</title>
  <style>${STATUS_PAGE_CSS}</style>
</head>
<body style="margin: 0">
  <div class="ttr-sp" data-chrome="page" data-status-page="not-found">
    <main class="ttr-sp__main" aria-labelledby="office-not-found-title">
      <div class="ttr-sp__panel">
        <p class="ttr-sp__code" aria-hidden="true">${page.code}</p>
        <h1 class="ttr-sp__title" id="office-not-found-title">${page.title}</h1>
        <p class="ttr-sp__desc">${page.description}</p>
        <div class="ttr-sp__actions">
          <a href="/" data-primary="">${copy.home}</a>
          <a href="/contact">${copy.help}</a>
        </div>
      </div>
    </main>
  </div>
</body>
</html>`;

  return new NextResponse(html, {
    status: 404,
    headers: {
      'Cache-Control': 'private, no-store',
      'Content-Type': 'text/html; charset=utf-8',
    },
  });
}
