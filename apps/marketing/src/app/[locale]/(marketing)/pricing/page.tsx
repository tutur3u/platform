import { NO_INDEX_ROBOTS } from '@tuturuuu/utils/common/metadata';
import type { Metadata } from '@tuturuuu/start-bridge/next';
import { redirect } from '@tuturuuu/start-bridge/next/navigation';

export const metadata: Metadata = {
  title: 'Tuturuuu Pricing',
  description:
    'Understand pricing tiers and what is included with each Tuturuuu plan.',
  robots: NO_INDEX_ROBOTS,
};

async function PricingPage() {
  redirect('/?hash-nav=1#pricing');
}

export default PricingPage;
