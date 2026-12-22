import type { NextRequest } from 'next/server';
import { supplyName } from '@/lib/sso/http';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ transactionId: string }> }
) {
  return supplyName(request, (await context.params).transactionId);
}
