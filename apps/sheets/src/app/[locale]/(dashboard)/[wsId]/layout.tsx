import { OfficeWorkspaceLayout } from '@tuturuuu/satellite/office-workspace-layout';
import { connection } from '@tuturuuu/start-bridge/next/server';
import type { ReactNode } from 'react';
import { TTR_URL } from '@/constants/common';
import { officeApiOptions, requireSheetsSession } from '@/lib/office-api';

export default async function SheetsWorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ wsId: string }>;
}) {
  await connection();
  const [{ wsId }, user, options] = await Promise.all([
    params,
    requireSheetsSession(),
    officeApiOptions(),
  ]);
  return (
    <OfficeWorkspaceLayout
      app="sheets"
      webAppUrl={TTR_URL}
      ws={wsId}
      userId={user.id}
      options={options}
    >
      {children}
    </OfficeWorkspaceLayout>
  );
}
