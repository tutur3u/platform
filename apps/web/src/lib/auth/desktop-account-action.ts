/** The action header that the gateway passes on, see `CLIENT_ACTION_HEADERS`. */
export const ACCOUNT_ACTION_HEADER = 'x-tuturuuu-account-action';

/**
 * A POST that the desktop app sends itself, outside of any page. No page of
 * another website can send one: its browser would add an `Origin` to a POST,
 * would name the page in `Sec-Fetch-Site`, and would ask first before it sent
 * this header. It says nothing about who is asking. The route still has to
 * verify the session.
 */
export function isDesktopAccountAction(
  request: Pick<Request, 'headers' | 'method'>
): boolean {
  const { headers, method } = request;
  const site = headers.get('sec-fetch-site');
  return (
    method === 'POST' &&
    headers.get(ACCOUNT_ACTION_HEADER) === '1' &&
    !headers.has('origin') &&
    !headers.has('referer') &&
    (site === null || site === 'none')
  );
}
