import type { NextRequest } from 'next/server';
import { labsJson, requireLabsAccess } from '@/lib/hive/labs-access';

export async function GET(request: NextRequest) {
  const result = await requireLabsAccess(request);
  if (!result.ok) return result.response;

  return labsJson({
    hasAccess: true,
    isAdmin: true,
    member: null,
    request: null,
    status: 'approved',
  });
}
