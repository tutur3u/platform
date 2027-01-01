import { NO_INDEX_ROBOTS } from '@tuturuuu/utils/common/metadata';
import type { Metadata } from '@tuturuuu/start-bridge/next';
import { headers } from '@tuturuuu/start-bridge/next/headers';
import { notFound, redirect } from '@tuturuuu/start-bridge/next/navigation';
import {
  buildGatewayRedirectUrl,
  GATEWAY_SEARCH_HEADER,
  getGatewayApp,
} from '@/lib/apps-registry';

export const metadata: Metadata = {
  robots: NO_INDEX_ROBOTS,
};

interface Props {
  params: Promise<{
    appSlug: string;
    path?: string[];
  }>;
}

export default async function GatewayRedirectPage({ params }: Props) {
  const { appSlug, path } = await params;
  const app = getGatewayApp(appSlug);

  if (!app) {
    notFound();
  }

  redirect(
    buildGatewayRedirectUrl({
      app,
      path,
      search: (await headers()).get(GATEWAY_SEARCH_HEADER) ?? '',
    })
  );
}
