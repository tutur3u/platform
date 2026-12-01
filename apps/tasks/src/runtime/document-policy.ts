import { defaultContentSecurityPolicy } from '@tuturuuu/start-bridge/csp';

const OFFLINE_PAGE_POLICY =
  "script-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

export function tasksDocumentPolicy(nonce: string, { path }: { path: string }) {
  return path === '/offline.html'
    ? OFFLINE_PAGE_POLICY
    : `${defaultContentSecurityPolicy(nonce)}; form-action 'self'`;
}
