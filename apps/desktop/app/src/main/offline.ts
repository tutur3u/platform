import { APP_ORIGIN } from './config.ts';
import { languageOf, stringsFor } from './strings.ts';
import { isFirstPartyUrl } from './url-policy.ts';

/** Chromium reports a cancelled or replaced navigation with this code. */
const ERR_ABORTED = -3;

export function shouldShowOfflinePage(failure: {
  errorCode: number;
  isMainFrame: boolean;
}): boolean {
  return failure.isMainFrame && failure.errorCode !== ERR_ABORTED;
}

export function retryTarget(failedUrl: string): string {
  return isFirstPartyUrl(failedUrl)
    ? new URL(failedUrl).href
    : `${APP_ORIGIN}/`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** A self-contained page with no script, so it works without any network. */
export function offlinePageUrl(failedUrl: string, locale: string): string {
  const text = stringsFor(locale);
  const html = `<!doctype html>
<html lang="${languageOf(locale)}">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${text.offlineTitle}</title>
<style>
:root { color-scheme: light dark; }
body { margin: 0; min-height: 100vh; display: grid; place-content: center; justify-items: center; gap: 12px; padding: 24px; box-sizing: border-box; font: 15px/1.5 system-ui; text-align: center; background: Canvas; color: CanvasText; }
h1 { margin: 0; font-size: 20px; }
p { margin: 0; }
a { margin-top: 8px; padding: 8px 16px; border-radius: 8px; background: CanvasText; color: Canvas; text-decoration: none; }
</style>
<h1>${text.offlineTitle}</h1>
<p>${text.offlineBody}</p>
<a href="${escapeHtml(retryTarget(failedUrl))}">${text.retry}</a>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
