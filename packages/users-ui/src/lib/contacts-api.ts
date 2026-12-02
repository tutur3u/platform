import { resolveOwnAppApiPath } from '@tuturuuu/internal-api/client';

/**
 * A Contacts API path for browser fetches from users-ui. Inside Contacts, its
 * own routes resolve under the app base (`/contacts/api/...` on
 * `tuturuuu.com/contacts`, unchanged on the subdomain); in any other app
 * (Web), the path is unchanged.
 */
export function contactsApiPath(path: string): string {
  return resolveOwnAppApiPath('contacts', path);
}
