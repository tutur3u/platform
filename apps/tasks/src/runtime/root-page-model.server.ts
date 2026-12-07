import { withForwardedInternalApiAuth } from '@tuturuuu/internal-api';
import { getSatelliteAppSessionUser } from '@tuturuuu/satellite/auth';
import { headers } from '@tuturuuu/start-bridge/next/headers';
import { notFound, redirect } from '@tuturuuu/start-bridge/next/navigation';
import { maybeBridgeRequest } from '@tuturuuu/start-bridge/request-context/reader';
import {
  isRootRedirectExcluded,
  resolveTasksRootEntry,
} from '../lib/tasks/root-entry';

/**
 * The app root (`/`, `/<locale>`) reached without the proxy (client
 * navigation through a server function): the same authenticated decision
 * `proxy.ts` makes for document requests. Excluded roots have no page, as in
 * the Next build.
 */
export async function rootEntry({
  locale,
  localePrefixed,
  search,
}: {
  locale: string;
  localePrefixed: boolean;
  search: string;
}) {
  if (isRootRedirectExcluded(new URLSearchParams(search))) notFound();
  const user = await getSatelliteAppSessionUser('tasks');
  if (!user?.id) redirect('/login');
  const requestSignal = maybeBridgeRequest()?.request.signal;
  const requestHeaders = await headers();
  return resolveTasksRootEntry({
    auth: withForwardedInternalApiAuth(requestHeaders),
    locale,
    localePrefixed,
    search,
    requestHeaders,
    ...(requestSignal && { requestSignal }),
  });
}
