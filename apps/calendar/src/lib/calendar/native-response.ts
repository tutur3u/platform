import { NextResponse } from 'next/server';

export function nativeError(
  code:
    | 'expired'
    | 'cancelled'
    | 'used'
    | 'other_account'
    | 'scope_missing'
    | 'forbidden'
    | 'provider_unavailable',
  status: number
) {
  return NextResponse.json(
    { code },
    { status, headers: { 'Cache-Control': 'private, no-store' } }
  );
}
