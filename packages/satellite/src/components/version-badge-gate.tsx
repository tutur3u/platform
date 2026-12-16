import type { AppSessionTargetApp } from '@tuturuuu/auth/app-session';
import { VersionBadge } from '@tuturuuu/ui/custom/version-badge';
import { isExactTuturuuuDotComEmail } from '@tuturuuu/utils/email/client';
import { getPlatformReleaseInfo } from '@tuturuuu/utils/platform-release';
import { connection } from 'next/server';
import { getSatelliteConfirmedSessionEmail } from '../auth';

/**
 * Shows the release badge to Tuturuuu staff. The gate reads the session's
 * confirmed Auth email, so a verified app session adds no request to the
 * page render.
 */
export async function SatelliteVersionBadge({
  appName,
  sessionApp,
}: {
  appName: string;
  sessionApp?: AppSessionTargetApp;
}) {
  await connection();

  const email = await getSatelliteConfirmedSessionEmail(sessionApp);

  if (!isExactTuturuuuDotComEmail(email)) {
    return null;
  }

  return <VersionBadge release={getPlatformReleaseInfo(appName)} />;
}
