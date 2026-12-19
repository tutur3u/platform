import { redirect } from '@tuturuuu/start-bridge/next/navigation';

export default async function StorefrontCheckoutCancelPage({
  params,
}: {
  params: Promise<{ storeSlug: string }>;
}) {
  const { storeSlug } = await params;
  redirect(`/${storeSlug}/cart`);
}
