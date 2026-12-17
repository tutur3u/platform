import { getSatelliteCurrentUser } from '@tuturuuu/satellite/auth';
import { cookies } from 'next/headers';
import { LOCALE_COOKIE_NAME } from '@/constants/common';
import { MailUserNav } from './mail-user-nav';

export async function MailUserNavServer({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const [cookieStore, user] = await Promise.all([
    cookies(),
    getSatelliteCurrentUser(),
  ]);
  return (
    <MailUserNav
      locale={cookieStore.get(LOCALE_COOKIE_NAME)?.value}
      user={user}
      workspaceId={workspaceId}
    />
  );
}
