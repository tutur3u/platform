import { Polar } from '@polar-sh/sdk';
import { SDKHooks } from '@polar-sh/sdk/hooks/hooks';
import { HTTPClient } from '@polar-sh/sdk/lib/http';

/**
 * Polar API version sent with every request.
 *
 * Polar serves unversioned requests with whichever version is "Current", and
 * that moves at each quarterly release. Pinning keeps request and response
 * shapes stable until the code is migrated on purpose.
 *
 * @see https://polar.sh/docs/api-reference/2026-10/versioning#pinning-api-requests
 */
export const POLAR_API_VERSION = '2026-10';

export const POLAR_VERSION_HEADER = 'Polar-Version';

const VERSION_PINNED = Symbol.for('@tuturuuu/payment/polar-version-pinned');

/**
 * Every SDK client (the `Polar` class, its sub-resources, `PolarCore` and the
 * standalone funcs) sends through `SDKHooks.prototype.beforeRequest`. Pinning
 * the version there covers clients built by reflection, such as
 * `Object.getPrototypeOf(VersionedPolar)` or `client.products.constructor`,
 * which never see the versioned HTTP client below. It applies to every client
 * in the process once this module loads; the repository guard keeps SDK
 * imports behind this module, so any SDK use loads it.
 */
const pinSdkHooks = () => {
  const prototype = SDKHooks.prototype as SDKHooks & {
    [VERSION_PINNED]?: true;
  };
  if (prototype[VERSION_PINNED]) return;
  const beforeRequest = prototype.beforeRequest;
  prototype.beforeRequest = async function (
    this: SDKHooks,
    ...args: Parameters<SDKHooks['beforeRequest']>
  ) {
    const request = await beforeRequest.apply(this, args);
    request.headers.set(POLAR_VERSION_HEADER, POLAR_API_VERSION);
    return request;
  };
  Object.defineProperty(prototype, VERSION_PINNED, { value: true });
};

pinSdkHooks();

/**
 * HTTP client for the Polar SDK that stamps {@link POLAR_API_VERSION} on every
 * outgoing request, overriding any other value.
 */
export const createVersionedPolarHttpClient = (
  options: ConstructorParameters<typeof HTTPClient>[0] = {}
) =>
  new HTTPClient(options).addHook('beforeRequest', (request) => {
    request.headers.set(POLAR_VERSION_HEADER, POLAR_API_VERSION);
    return request;
  });

/**
 * Polar SDK client that always uses the versioned HTTP client. A subclass
 * (rather than an option) keeps `client.constructor` versioned too, and a
 * caller-supplied `httpClient` cannot replace it.
 */
export class VersionedPolar extends Polar {
  constructor(options: ConstructorParameters<typeof Polar>[0] = {}) {
    super({ ...options, httpClient: createVersionedPolarHttpClient() });
  }
}
