import { permanentRedirect } from 'next/navigation';
import { getInventoryPromotionsUrl } from '@/lib/inventory-url';

// Promotions are managed in Inventory. Finance keeps this route so existing
// links and bookmarks land on the Inventory promotions page.
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ wsId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ wsId }, query] = await Promise.all([params, searchParams]);
  permanentRedirect(getInventoryPromotionsUrl(wsId, query));
}
