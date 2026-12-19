import { redirect } from '@tuturuuu/start-bridge/next/navigation';

export default async function StorefrontPage({
  params,
}: {
  params: Promise<{ storeSlug: string }>;
}) {
  const { storeSlug } = await params;
  redirect(`/${storeSlug}`);
}
