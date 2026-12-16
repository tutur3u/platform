export { ResourceNotFound } from '@polar-sh/sdk/models/errors/resourcenotfound';

import { VersionedPolar } from './version';

/**
 * Creates a Polar client for server-side usage with Organization Access Token (OAT).
 *
 * This client authenticates with an OAT and should ONLY be used server-side for:
 * - Managing products, prices, checkouts, orders, and subscriptions
 * - Admin dashboards, internal tools, and automation
 * - Provisioning and privileged organization-level operations
 *
 * Environment Variables:
 * - `POLAR_ACCESS_TOKEN`: Your Organization Access Token (required)
 * - `POLAR_SANDBOX`: Set to 'true' to use sandbox environment for testing
 *
 * Every request carries the pinned `Polar-Version` header (see ./version).
 *
 * SECURITY: Never expose this client or its access token in client-side code.
 *
 * @returns Polar client configured for production or sandbox environment
 * @see https://polar.sh/docs/api/overview for authentication details
 */
type CreatePolarClientOptions = {
  accessToken?: string;
  environment?: 'production' | 'sandbox';
  sandbox?: boolean;
};

export const createPolarClient = (options: CreatePolarClientOptions = {}) => {
  const sandbox =
    options.environment === 'sandbox' ||
    options.sandbox === true ||
    (options.environment !== 'production' &&
      process.env.POLAR_SANDBOX === 'true');

  return new VersionedPolar({
    accessToken: options.accessToken ?? process.env.POLAR_ACCESS_TOKEN ?? '',
    server: sandbox ? 'sandbox' : 'production',
    timeoutMs: 10_000,
  });
};
