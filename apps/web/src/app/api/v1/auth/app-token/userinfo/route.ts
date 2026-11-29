import type { NextRequest } from 'next/server';
import { externalSessionRequest } from '@/lib/auth/external-session-http';

export function POST(request: NextRequest) {
  return externalSessionRequest(request, 'userinfo');
}

export const GET = POST;
