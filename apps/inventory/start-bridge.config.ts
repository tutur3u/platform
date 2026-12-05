import { defineBridgeAppConfig } from '@tuturuuu/start-bridge/start/app-config';

export default defineBridgeAppConfig({
  mounts: {
    rootHosts: ['inventory.tuturuuu.com', 'inventory.tutur3u.com'],
    mountHosts: ['tuturuuu.com'],
    basePath: '/inventory',
    // On tuturuuu.com/inventory the app sees only these cookies, the logout
    // fence and an access-token-only Supabase session, and it writes only
    // these, host-only at `Path=/inventory`. Web owns every session cookie.
    isolation: {
      ownedCookies: [
        'NEXT_LOCALE',
        'sidebar-collapsed',
        'sidebar-behavior',
        'sidebar-behavior-updated-at',
      ],
    },
    unknownHost: 'reject',
  },
  async wrapResponse(response, { request }) {
    const { applyResponsePolicy } =
      await import('./src/start-bridge/response-policy');
    return applyResponsePolicy(request, response);
  },
});
