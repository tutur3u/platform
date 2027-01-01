import { OfficeWorkspaceLayout } from '@tuturuuu/satellite/office-workspace-layout';
import { maybeBridgeRequest } from '@tuturuuu/start-bridge/request-context/reader';
import { connection } from '@tuturuuu/start-bridge/next/server';
import type { ReactNode } from 'react';
import { TTR_URL } from '@/constants/common';
import { officeApiOptions, requireSlidesSession } from '@/lib/office-api';

export default async function SlidesWorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  // Presenter documents open in a separate tab and authorize the deck in
  // loadSlidesItem. They do not need workspace menus or profile requests.
  const request = maybeBridgeRequest()?.request;
  if (request && /\/present\/?$/u.test(new URL(request.url).pathname)) {
    return children;
  }
  const [{ wsId }, user, options] = await Promise.all([
    params,
    requireSlidesSession(),
    officeApiOptions(),
  ]);
  return (
    <OfficeWorkspaceLayout
      app="slides"
      webAppUrl={TTR_URL}
      ws={wsId}
      userId={user.id}
      options={options}
    >
      {children}
    </OfficeWorkspaceLayout>
  );
}
