import { StatusPageDocument } from '@tuturuuu/ui/custom/status-page';
import { type NextRequest, NextResponse } from 'next/server';
import { renderToReadableStream } from 'react-dom/server.edge';

export async function officePageNotFound(
  request: NextRequest,
  locale?: string
) {
  const html =
    request.method === 'HEAD'
      ? null
      : await renderToReadableStream(
          <StatusPageDocument
            backNavigation="href"
            helpHref="/contact"
            locale={locale ?? null}
            variant="not-found"
          />
        );
  return new NextResponse(html, {
    status: 404,
    headers: {
      'Cache-Control': 'private, no-store',
      'Content-Type': 'text/html; charset=utf-8',
    },
  });
}
