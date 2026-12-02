export const GATEWAY_PREFIX = '/api/v1/mobile-calendar';

export function calendarGatewayRoute(pathname: string) {
  if (!pathname.startsWith(`${GATEWAY_PREFIX}/`)) return null;
  const path = pathname.slice(GATEWAY_PREFIX.length);
  const policy = routePolicy(path);
  return policy ? { path, ...policy } : null;
}

// Only the native Calendar repository's JSON APIs are forwarded. OAuth
// callbacks, media, AI endpoints, cron routes and arbitrary URLs are excluded.
function routePolicy(
  path: string
): { methods: string[]; retryRead?: true } | null {
  const id = '[a-zA-Z0-9_-]+';
  const uuid =
    '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
  if (new RegExp(`^/api/v1/workspaces/${id}/calendar/colors$`).test(path)) {
    // Color reads may update Calendar's stored provider color.
    return { methods: ['GET'] };
  }
  if (
    new RegExp(`^/api/v1/workspaces/${id}/calendar/default-source$`).test(path)
  ) {
    return { methods: ['GET'], retryRead: true };
  }
  if (
    path === '/api/v1/users/calendar-settings' ||
    new RegExp(`^/api/v1/workspaces/${id}/calendar-settings$`).test(path)
  ) {
    return { methods: ['GET', 'PATCH'], retryRead: true };
  }
  if (new RegExp(`^/api/v1/workspaces/${id}/calendar/events$`).test(path)) {
    return { methods: ['GET', 'POST'], retryRead: true };
  }
  if (
    new RegExp(`^/api/v1/workspaces/${id}/calendar/events/${id}$`).test(path)
  ) {
    return { methods: ['GET', 'PUT', 'DELETE'], retryRead: true };
  }
  if (
    new RegExp(
      `^/api/v1/workspaces/${id}/calendar/events/${id}/response$`
    ).test(path)
  ) {
    return { methods: ['POST'] };
  }
  // Read-only attendee snapshot of an organized provider event.
  if (
    new RegExp(
      `^/api/v1/workspaces/${id}/calendar/events/${uuid}/attendees$`
    ).test(path)
  ) {
    return { methods: ['GET'] };
  }
  // Tuturuuu event guests: list and invite, then remove one guest. Guest
  // settings, the optional flag and "Send update" stay web-only.
  if (
    new RegExp(
      `^/api/v1/workspaces/${id}/calendar/events/${uuid}/guests$`
    ).test(path)
  ) {
    return { methods: ['GET', 'POST'], retryRead: true };
  }
  if (
    new RegExp(
      `^/api/v1/workspaces/${id}/calendar/events/${uuid}/guests/${uuid}$`
    ).test(path)
  ) {
    return { methods: ['DELETE'] };
  }
  // Native recurring series: the list/occurrence read and create, then one
  // series read, scoped update and scoped delete. Series ids are UUIDs, which
  // also keeps sibling routes such as `series/provider-operations` out.
  if (new RegExp(`^/api/v1/workspaces/${id}/calendar/series$`).test(path)) {
    return { methods: ['GET', 'POST'], retryRead: true };
  }
  if (
    new RegExp(`^/api/v1/workspaces/${id}/calendar/series/${uuid}$`).test(path)
  ) {
    return { methods: ['GET', 'PUT', 'DELETE'], retryRead: true };
  }
  if (path === '/api/v1/calendar/auth/accounts')
    return { methods: ['GET', 'DELETE'], retryRead: true };
  if (path === '/api/v1/calendar/connections')
    return { methods: ['GET', 'PATCH'], retryRead: true };
  if (
    path === '/api/v1/calendar/auth' ||
    path === '/api/v1/calendar/auth/microsoft'
  )
    return { methods: ['GET'] };
  return null;
}
