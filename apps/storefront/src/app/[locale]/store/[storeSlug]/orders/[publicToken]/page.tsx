import { redirect } from '@tuturuuu/start-bridge/next/navigation';

export default async function StorefrontOrderPage({
  params,
}: {
  params: Promise<{ publicToken: string; storeSlug: string }>;
}) {
  const { publicToken, storeSlug } = await params;
  redirect(`/${storeSlug}/orders/${publicToken}`);
}
