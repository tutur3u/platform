export const PRIVATE_CALENDAR_CACHE_CONTROL = 'private, no-store';

export function setPrivateCalendarHeaders(headers: Headers) {
  headers.set('Cache-Control', PRIVATE_CALENDAR_CACHE_CONTROL);
  for (const name of [
    'CDN-Cache-Control',
    'Cloudflare-CDN-Cache-Control',
    'Vercel-CDN-Cache-Control',
  ]) {
    headers.delete(name);
  }
}

export function withPrivateCalendarResponse<Args extends unknown[]>(
  handler: (...args: Args) => Response | Promise<Response>
) {
  return async (...args: Args): Promise<Response> => {
    const response = await handler(...args);
    const headers = new Headers(response.headers);
    setPrivateCalendarHeaders(headers);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}
